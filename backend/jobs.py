"""In-memory background job manager with progress tracking, cancellation, limits, and cleanup."""

from __future__ import annotations

import logging
import os
import secrets
import shutil
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .config import (
    DOWNLOAD_DIR,
    JOB_TTL_SECONDS,
    MAX_ACTIVE_JOBS,
    MAX_BATCH_ZIP_BYTES,
    MAX_CONCURRENT_JOBS,
    MAX_JOBS_PER_IP,
)
from .downloader import JobCancelledError, execute_download, sanitize_filename
from .platforms import SAFE_ID_RE, detect_platform

logger = logging.getLogger("clipvault.jobs")


class JobLimitError(RuntimeError):
    """Raised when global or per-client job queue limits are exceeded."""


@dataclass
class DownloadJob:
    id: str
    url: str
    mode: str
    platform: str
    options: dict[str, Any]
    batch_id: str | None = None
    client_ip: str = field(default="unknown", repr=False)
    status: str = "queued"  # queued | running | completed | failed | cancelled
    stage: str = "Queued"
    progress: int = 0
    message: str = "Waiting in queue…"
    speed: float | None = None
    eta: int | None = None
    downloaded: int | None = None
    total: int | None = None
    error: str | None = None
    title: str | None = None
    filename: str | None = None
    file_path: str | None = None
    file_size: int | None = None
    mime: str | None = None
    thumbnail: str | None = None
    skipped_count: int = 0
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "url": self.url,
            "mode": self.mode,
            "platform": self.platform,
            "batch_id": self.batch_id,
            "status": self.status,
            "stage": self.stage,
            "progress": self.progress,
            "message": self.message,
            "speed": self.speed,
            "eta": self.eta,
            "downloaded": self.downloaded,
            "total": self.total,
            "error": self.error,
            "title": self.title,
            "filename": self.filename,
            "file_size": self.file_size,
            "mime": self.mime,
            "thumbnail": self.thumbnail,
            "skipped_count": self.skipped_count,
            "download_url": f"/api/jobs/{self.id}/file" if self.status == "completed" and self.file_path else None,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


class JobManager:
    def __init__(self) -> None:
        self._jobs: dict[str, DownloadJob] = {}
        self._batches: dict[str, list[str]] = {}
        self._batch_locks: dict[str, threading.Lock] = {}
        self._batch_zip_keys: dict[str, tuple[tuple[str, int], ...]] = {}
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=MAX_CONCURRENT_JOBS)

    def cleanup_expired(self) -> None:
        cutoff = time.time() - JOB_TTL_SECONDS
        with self._lock:
            expired_ids = [
                jid for jid, job in self._jobs.items()
                if job.updated_at < cutoff and job.status in {"completed", "failed", "cancelled"}
            ]
            for jid in expired_ids:
                self._jobs.pop(jid, None)
                shutil.rmtree(DOWNLOAD_DIR / jid, ignore_errors=True)
            for bid in list(self._batches.keys()):
                remaining = [jid for jid in self._batches[bid] if jid in self._jobs]
                if not remaining:
                    self._batches.pop(bid, None)
                    self._batch_locks.pop(bid, None)
                    self._batch_zip_keys.pop(bid, None)
                    zip_file = DOWNLOAD_DIR / f"batch_{bid}.zip"
                    zip_file.unlink(missing_ok=True)
                else:
                    self._batches[bid] = remaining

    def _active_count_for_ip_locked(self, client_ip: str) -> int:
        return sum(
            1
            for j in self._jobs.values()
            if j.client_ip == client_ip and j.status in {"queued", "running"}
        )

    def create_job(
        self,
        url: str,
        mode: str,
        options: dict[str, Any],
        batch_id: str | None = None,
        client_ip: str = "unknown",
    ) -> DownloadJob:
        self.cleanup_expired()
        jid = secrets.token_hex(16)
        platform = detect_platform(url)["id"]
        job = DownloadJob(
            id=jid,
            url=url,
            mode=mode,
            platform=platform,
            options=options,
            batch_id=batch_id,
            client_ip=client_ip,
        )
        with self._lock:
            if len(self._jobs) >= MAX_ACTIVE_JOBS:
                raise JobLimitError("Server queue is full right now. Please try again in a moment.")
            if self._active_count_for_ip_locked(client_ip) >= MAX_JOBS_PER_IP:
                raise JobLimitError("Too many active downloads from your network. Wait for current jobs to finish.")
            self._jobs[jid] = job
            if batch_id:
                self._batches.setdefault(batch_id, []).append(jid)
                self._batch_locks.setdefault(batch_id, threading.Lock())
        self._executor.submit(self._run, jid)
        return job

    def create_batch(
        self,
        urls: list[str],
        mode: str,
        options: dict[str, Any],
        client_ip: str = "unknown",
    ) -> tuple[str, list[DownloadJob]]:
        self.cleanup_expired()
        bid = secrets.token_hex(16)
        jobs: list[DownloadJob] = []
        with self._lock:
            if len(self._jobs) + len(urls) > MAX_ACTIVE_JOBS:
                raise JobLimitError("Server queue is full right now. Try a smaller batch or wait a moment.")
            if self._active_count_for_ip_locked(client_ip) + len(urls) > MAX_JOBS_PER_IP:
                raise JobLimitError("Too many active downloads from your network. Wait for current jobs to finish.")
            self._batch_locks[bid] = threading.Lock()
            self._batches[bid] = []
            for u in urls:
                jid = secrets.token_hex(16)
                job = DownloadJob(
                    id=jid,
                    url=u,
                    mode=mode,
                    platform=detect_platform(u)["id"],
                    options=dict(options),
                    batch_id=bid,
                    client_ip=client_ip,
                )
                self._jobs[jid] = job
                self._batches[bid].append(jid)
                jobs.append(job)
        for job in jobs:
            self._executor.submit(self._run, job.id)
        return bid, jobs

    def get_job(self, job_id: str) -> DownloadJob | None:
        if not SAFE_ID_RE.fullmatch(job_id or ""):
            return None
        with self._lock:
            return self._jobs.get(job_id)

    def get_batch_jobs(self, batch_id: str) -> list[DownloadJob]:
        if not SAFE_ID_RE.fullmatch(batch_id or ""):
            return []
        with self._lock:
            ids = list(self._batches.get(batch_id, []))
            return [self._jobs[i] for i in ids if i in self._jobs]

    def get_batch_zip_path(self, batch_id: str) -> Path | None:
        if not SAFE_ID_RE.fullmatch(batch_id or ""):
            return None
        root = DOWNLOAD_DIR.resolve()
        zip_path = (DOWNLOAD_DIR / f"batch_{batch_id}.zip").resolve()
        if not zip_path.is_relative_to(root) or not zip_path.is_file():
            return None
        return zip_path

    def cancel_job(self, job_id: str) -> DownloadJob | None:
        if not SAFE_ID_RE.fullmatch(job_id or ""):
            return None
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            job.cancel_event.set()
            if job.status in {"queued", "running"}:
                job.status = "cancelled"
                job.stage = "Cancelled"
                job.message = "Download cancelled."
                job.updated_at = time.time()
            return job

    def build_batch_zip(self, batch_id: str) -> Path:
        if not SAFE_ID_RE.fullmatch(batch_id or ""):
            raise ValueError("Invalid batch ID.")
        with self._lock:
            ids = list(self._batches.get(batch_id, []))
            if not ids:
                raise ValueError("Batch not found or expired.")
            batch_lock = self._batch_locks.setdefault(batch_id, threading.Lock())

        root = DOWNLOAD_DIR.resolve()
        with batch_lock:
            jobs = self.get_batch_jobs(batch_id)
            ready: list[tuple[DownloadJob, Path, int]] = []
            for job in jobs:
                if job.status != "completed" or not job.file_path:
                    continue
                fp = Path(job.file_path).resolve()
                if not fp.is_relative_to(root) or not fp.is_file():
                    continue
                try:
                    size = fp.stat().st_size
                except OSError:
                    continue
                ready.append((job, fp, size))

            if not ready:
                raise ValueError("No completed files are ready in this batch yet.")

            total_bytes = sum(size for _, _, size in ready)
            if total_bytes > MAX_BATCH_ZIP_BYTES:
                raise ValueError("Combined batch size exceeds the maximum ZIP limit.")

            zip_path = (DOWNLOAD_DIR / f"batch_{batch_id}.zip").resolve()
            if not zip_path.is_relative_to(root):
                raise ValueError("Invalid batch ZIP path.")

            cache_key = tuple((job.id, size) for job, _, size in ready)
            with self._lock:
                cached = self._batch_zip_keys.get(batch_id)
            if cached == cache_key and zip_path.is_file():
                return zip_path

            tmp_path = (DOWNLOAD_DIR / f".batch_{batch_id}_{secrets.token_hex(4)}.tmp").resolve()
            try:
                used_names: set[str] = set()
                with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_STORED) as zf:
                    for _, fp, _ in ready:
                        arc = sanitize_filename(fp.stem) + fp.suffix
                        counter = 2
                        while arc in used_names:
                            arc = f"{sanitize_filename(fp.stem)}_{counter}{fp.suffix}"
                            counter += 1
                        used_names.add(arc)
                        zf.write(fp, arcname=arc)
                os.replace(tmp_path, zip_path)
            except OSError as exc:
                tmp_path.unlink(missing_ok=True)
                logger.exception("Failed to build batch ZIP for %s", batch_id)
                raise RuntimeError("Could not build the batch ZIP archive.") from exc

            with self._lock:
                self._batch_zip_keys[batch_id] = cache_key
            return zip_path

    def _run(self, job_id: str) -> None:
        job = self.get_job(job_id)
        if not job:
            return
        with self._lock:
            if job.cancel_event.is_set() or job.status == "cancelled":
                return
            job.status = "running"
            job.stage = "Starting"
            job.updated_at = time.time()

        job_dir = (DOWNLOAD_DIR / job_id).resolve()
        if not job_dir.is_relative_to(DOWNLOAD_DIR.resolve()):
            with self._lock:
                job.status = "failed"
                job.stage = "Failed"
                job.error = "Invalid job directory."
                job.message = "Invalid job directory."
                job.updated_at = time.time()
            return

        def on_progress(payload: dict[str, Any]) -> None:
            with self._lock:
                if job.cancel_event.is_set():
                    return
                for key in ("stage", "progress", "message", "speed", "eta", "downloaded", "total"):
                    if key in payload:
                        setattr(job, key, payload[key])
                job.updated_at = time.time()

        def check_cancel() -> None:
            if job.cancel_event.is_set():
                raise JobCancelledError("Cancelled by user")

        try:
            result = execute_download(
                job_dir=job_dir,
                url=job.url,
                mode=job.mode,
                quality=job.options.get("quality", "best"),
                audio_format=job.options.get("audio_format", "mp3_192"),
                compress=job.options.get("compress", "none"),
                trim_start=job.options.get("trim_start"),
                trim_end=job.options.get("trim_end"),
                gif_fps=int(job.options.get("gif_fps", 12)),
                gif_width=int(job.options.get("gif_width", 480)),
                subtitle_lang=job.options.get("subtitle_lang", "en"),
                selected_indices=job.options.get("selected_indices"),
                on_progress=on_progress,
                check_cancel=check_cancel,
            )
            cancelled = False
            with self._lock:
                if job.cancel_event.is_set() or job.status == "cancelled":
                    cancelled = True
                else:
                    skipped = int(result.get("skipped_count") or 0)
                    job.status = "completed"
                    job.stage = "Ready"
                    job.progress = 100
                    job.skipped_count = skipped
                    job.message = (
                        f"Ready to save ({skipped} unavailable item(s) skipped)."
                        if skipped > 0
                        else "Ready to save."
                    )
                    job.speed = None
                    job.eta = None
                    job.title = result["title"]
                    job.filename = result["filename"]
                    job.file_path = str(result["path"])
                    job.file_size = result["size"]
                    job.mime = result["mime"]
                    job.thumbnail = result.get("thumbnail")
                    job.updated_at = time.time()
            if cancelled:
                shutil.rmtree(job_dir, ignore_errors=True)
        except JobCancelledError:
            shutil.rmtree(job_dir, ignore_errors=True)
            with self._lock:
                job.status = "cancelled"
                job.stage = "Cancelled"
                job.message = "Download cancelled."
                job.updated_at = time.time()
        except (ValueError, RuntimeError) as exc:
            logger.info("Job %s failed: %s", job_id, exc)
            shutil.rmtree(job_dir, ignore_errors=True)
            with self._lock:
                job.status = "failed"
                job.stage = "Failed"
                job.error = str(exc)
                job.message = str(exc)
                job.speed = None
                job.eta = None
                job.updated_at = time.time()
        except Exception:
            logger.exception("Unexpected error in job %s", job_id)
            shutil.rmtree(job_dir, ignore_errors=True)
            with self._lock:
                job.status = "failed"
                job.stage = "Failed"
                job.error = "Download failed due to an unexpected server error."
                job.message = "Download failed due to an unexpected server error."
                job.speed = None
                job.eta = None
                job.updated_at = time.time()


manager = JobManager()

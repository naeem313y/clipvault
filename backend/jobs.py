"""In-memory background job manager with progress tracking, cancellation, and cleanup."""

from __future__ import annotations

import shutil
import threading
import time
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .config import DOWNLOAD_DIR, JOB_TTL_SECONDS, MAX_CONCURRENT_JOBS
from .downloader import JobCancelledError, execute_download, sanitize_filename
from .platforms import detect_platform


@dataclass
class DownloadJob:
    id: str
    url: str
    mode: str
    platform: str
    options: dict[str, Any]
    batch_id: str | None = None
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
            "download_url": f"/api/jobs/{self.id}/file" if self.status == "completed" and self.file_path else None,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


class JobManager:
    def __init__(self) -> None:
        self._jobs: dict[str, DownloadJob] = {}
        self._batches: dict[str, list[str]] = {}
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
                    zip_file = DOWNLOAD_DIR / f"batch_{bid}.zip"
                    zip_file.unlink(missing_ok=True)
                else:
                    self._batches[bid] = remaining

    def create_job(self, url: str, mode: str, options: dict[str, Any], batch_id: str | None = None) -> DownloadJob:
        self.cleanup_expired()
        jid = uuid.uuid4().hex[:12]
        platform = detect_platform(url)["id"]
        job = DownloadJob(id=jid, url=url, mode=mode, platform=platform, options=options, batch_id=batch_id)
        with self._lock:
            self._jobs[jid] = job
            if batch_id:
                self._batches.setdefault(batch_id, []).append(jid)
        self._executor.submit(self._run, jid)
        return job

    def create_batch(self, urls: list[str], mode: str, options: dict[str, Any]) -> tuple[str, list[DownloadJob]]:
        bid = uuid.uuid4().hex[:10]
        jobs = [self.create_job(u, mode, options, batch_id=bid) for u in urls]
        return bid, jobs

    def get_job(self, job_id: str) -> DownloadJob | None:
        with self._lock:
            return self._jobs.get(job_id)

    def get_batch_jobs(self, batch_id: str) -> list[DownloadJob]:
        with self._lock:
            ids = list(self._batches.get(batch_id, []))
            return [self._jobs[i] for i in ids if i in self._jobs]

    def cancel_job(self, job_id: str) -> DownloadJob | None:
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
        jobs = self.get_batch_jobs(batch_id)
        ready = [j for j in jobs if j.status == "completed" and j.file_path and Path(j.file_path).is_file()]
        if not ready:
            raise ValueError("No completed files are ready in this batch yet.")
        zip_path = DOWNLOAD_DIR / f"batch_{batch_id}.zip"
        used_names: set[str] = set()
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for job in ready:
                fp = Path(job.file_path)  # type: ignore[arg-type]
                arc = sanitize_filename(fp.stem) + fp.suffix
                counter = 2
                while arc in used_names:
                    arc = f"{sanitize_filename(fp.stem)}_{counter}{fp.suffix}"
                    counter += 1
                used_names.add(arc)
                zf.write(fp, arcname=arc)
        return zip_path

    def _run(self, job_id: str) -> None:
        job = self.get_job(job_id)
        if not job or job.cancel_event.is_set():
            return
        with self._lock:
            job.status = "running"
            job.stage = "Starting"
            job.updated_at = time.time()

        job_dir = DOWNLOAD_DIR / job_id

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
            with self._lock:
                job.status = "completed"
                job.stage = "Ready"
                job.progress = 100
                job.message = "Ready to save."
                job.speed = None
                job.eta = None
                job.title = result["title"]
                job.filename = result["filename"]
                job.file_path = str(result["path"])
                job.file_size = result["size"]
                job.mime = result["mime"]
                job.thumbnail = result.get("thumbnail")
                job.updated_at = time.time()
        except JobCancelledError:
            shutil.rmtree(job_dir, ignore_errors=True)
            with self._lock:
                job.status = "cancelled"
                job.stage = "Cancelled"
                job.message = "Download cancelled."
                job.updated_at = time.time()
        except Exception as exc:
            shutil.rmtree(job_dir, ignore_errors=True)
            with self._lock:
                job.status = "failed"
                job.stage = "Failed"
                job.error = str(exc)
                job.message = str(exc)
                job.speed = None
                job.eta = None
                job.updated_at = time.time()


manager = JobManager()

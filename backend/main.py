"""FastAPI server for ClipVault API, safe media thumbnail proxy, and PWA frontend."""

from __future__ import annotations

import asyncio
import base64
from collections import deque
from contextlib import asynccontextmanager
from functools import lru_cache
import io
import json
import logging
import mimetypes
import os
from pathlib import Path
import re
import threading
import time
from typing import Annotated, Any, Literal
from urllib.parse import quote

import httpx
import qrcode
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import (
    ALLOWED_IMAGE_CONTENT_TYPES,
    APP_NAME,
    APP_TAGLINE,
    APP_VERSION,
    CLEANUP_INTERVAL_SECONDS,
    CREDITS,
    DOWNLOAD_DIR,
    ENABLE_API_DOCS,
    FRONTEND_DIR,
    MAX_BATCH_URLS,
    MAX_CONCURRENT_CHUNK_READS,
    MAX_CONCURRENT_THUMB_FETCHES,
    MAX_MULTI_ITEMS,
    MAX_REDIRECTS,
    MAX_THUMB_BYTES,
)
from .downloader import COMMON_HEADERS, get_engine_info, inspect_url
from .jobs import JobLimitError, manager
from .platforms import (
    PLATFORMS,
    SAFE_ID_RE,
    UPI_ID_RE,
    detect_platform,
    extract_urls,
    resolve_safe_redirect_url,
    validate_public_url,
)

logger = logging.getLogger("clipvault.api")
mimetypes.add_type("application/manifest+json", ".webmanifest")

_HEADER_BAD_CHARS_RE = re.compile(r'["\\\r\n]+')
MAX_SSE_SECONDS = 600


class _SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by (bucket, client_ip)."""

    def __init__(self, max_keys: int = 10_000) -> None:
        self._lock = threading.Lock()
        self._hits: dict[tuple[str, str], deque[float]] = {}
        self._max_keys = max_keys

    def check(self, bucket: str, client_ip: str, limit: int, window_seconds: float = 60.0) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        key = (bucket, client_ip)
        with self._lock:
            if len(self._hits) >= self._max_keys and key not in self._hits:
                # Evict oldest buckets to cap memory usage
                stale = [k for k, dq in self._hits.items() if not dq or dq[-1] < cutoff]
                for k in stale:
                    self._hits.pop(k, None)
                if len(self._hits) >= self._max_keys:
                    oldest_key = next(iter(self._hits))
                    self._hits.pop(oldest_key, None)
            dq = self._hits.setdefault(key, deque())
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                raise HTTPException(
                    status_code=429,
                    detail="Too many requests. Please wait a moment and try again.",
                    headers={"Retry-After": str(int(window_seconds))},
                )
            dq.append(now)


_rate_limiter = _SlidingWindowRateLimiter()
_thumb_semaphore: asyncio.Semaphore | None = None
_chunk_semaphore: asyncio.Semaphore | None = None


def _get_thumb_semaphore() -> asyncio.Semaphore:
    global _thumb_semaphore
    if _thumb_semaphore is None:
        _thumb_semaphore = asyncio.Semaphore(MAX_CONCURRENT_THUMB_FETCHES)
    return _thumb_semaphore


def _get_chunk_semaphore() -> asyncio.Semaphore:
    global _chunk_semaphore
    if _chunk_semaphore is None:
        _chunk_semaphore = asyncio.Semaphore(MAX_CONCURRENT_CHUNK_READS)
    return _chunk_semaphore


def _client_ip(request: Request) -> str:
    xff = request.headers.get("x-forwarded-for", "").strip()
    if xff:
        # Cloud Run / standard reverse proxies append the real client IP last.
        candidate = xff.split(",")[-1].strip()
        if candidate:
            return candidate[:64]
    return (request.client.host if request.client else "unknown")[:64]


def _enforce_rate_limit(request: Request, bucket: str, limit: int, window_seconds: float = 60.0) -> str:
    ip = _client_ip(request)
    _rate_limiter.check(bucket, ip, limit=limit, window_seconds=window_seconds)
    return ip


def _validate_id(raw_id: str, label: str = "ID") -> str:
    if not SAFE_ID_RE.fullmatch(raw_id or ""):
        raise HTTPException(status_code=404, detail=f"{label} not found.")
    return raw_id


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    async def _periodic_cleanup() -> None:
        while True:
            await asyncio.sleep(CLEANUP_INTERVAL_SECONDS)
            try:
                await asyncio.to_thread(manager.cleanup_expired)
            except Exception:
                logger.exception("Periodic job cleanup failed")

    task = asyncio.create_task(_periodic_cleanup())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title=APP_NAME,
    version=APP_VERSION,
    docs_url="/api/docs" if ENABLE_API_DOCS else None,
    redoc_url="/api/redoc" if ENABLE_API_DOCS else None,
    openapi_url="/openapi.json" if ENABLE_API_DOCS else None,
    lifespan=_lifespan,
)

_raw_cors = os.environ.get("CLIPVAULT_CORS_ORIGINS", "https://naeem313y.github.io").strip()
_cors_origins = [o.strip() for o in _raw_cors.split(",") if o.strip()] or ["https://naeem313y.github.io"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
    expose_headers=[
        "X-Total-Size",
        "X-Offset",
        "X-Chunk-Size",
        "X-Next-Offset",
        "X-Has-More",
        "X-Filename",
    ],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    proto = request.headers.get("x-forwarded-proto", request.url.scheme).lower()
    if proto == "https":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    if not request.url.path.startswith("/api/docs"):
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com; "
            "img-src 'self' data: https: http:; "
            "connect-src 'self' https: http:; "
            "frame-ancestors 'none'; "
            "base-uri 'self'; "
            "object-src 'none'",
        )
    return response


class InspectRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2048)


class ExtractLinksRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=20000)


class DownloadRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2048)
    mode: Literal["video", "audio", "gif", "thumbnail", "subtitle", "multi"] = "video"
    quality: str = Field(default="best", max_length=16)
    audio_format: Literal["mp3_320", "mp3_192", "mp3_128", "m4a", "wav"] = "mp3_192"
    compress: Literal["none", "balanced", "small"] = "none"
    trim_start: float | None = Field(default=None, ge=0, le=86400, allow_inf_nan=False)
    trim_end: float | None = Field(default=None, ge=0, le=86400, allow_inf_nan=False)
    gif_fps: int = Field(default=12, ge=6, le=20)
    gif_width: int = Field(default=480, ge=240, le=720)
    subtitle_lang: str = Field(default="en", pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$")
    selected_indices: list[int] | None = Field(default=None, max_length=MAX_MULTI_ITEMS)


class BatchRequest(BaseModel):
    text: str | None = Field(default=None, max_length=25000)
    urls: list[Annotated[str, Field(max_length=2048)]] | None = Field(default=None, max_length=MAX_BATCH_URLS)
    mode: Literal["video", "audio"] = "video"
    quality: str = Field(default="best", max_length=16)
    audio_format: Literal["mp3_320", "mp3_192", "mp3_128", "m4a", "wav"] = "mp3_192"
    compress: Literal["none", "balanced", "small"] = "none"


def _build_upi_uri(upi_id: str, payee_name: str, amount: float | None = None, note: str = "Support ClipVault") -> str:
    clean_upi = (upi_id or "").strip()
    if not UPI_ID_RE.fullmatch(clean_upi):
        raise ValueError("Invalid UPI ID configuration.")
    clean_note = (note or "Support ClipVault").strip()[:50]
    params = [
        f"pa={quote(clean_upi, safe='@')}",
        f"pn={quote(payee_name.strip())}",
        "cu=INR",
        f"tn={quote(clean_note)}",
    ]
    if amount is not None and amount > 0:
        formatted = f"{amount:.0f}" if amount == int(amount) else f"{amount:.2f}"
        params.append(f"am={formatted}")
    return "upi://pay?" + "&".join(params)


def _filtered_credits() -> dict[str, Any]:
    socials = [s for s in CREDITS["socials"] if s.get("url")]
    raw_donate = CREDITS.get("donate") or {}
    donate = raw_donate if (raw_donate.get("upi_id") or raw_donate.get("url")) else None
    return {
        "developer": CREDITS["developer"],
        "role": CREDITS["role"],
        "origin_badge": CREDITS["origin_badge"],
        "email": CREDITS["email"],
        "website": CREDITS["website"] or None,
        "copyright": CREDITS["copyright"],
        "socials": socials,
        "donate": donate,
    }


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "app": APP_NAME, "version": APP_VERSION}


@app.get("/api/meta")
def meta(request: Request) -> dict[str, Any]:
    _enforce_rate_limit(request, "meta", limit=60)
    eng = get_engine_info()
    return {
        "name": APP_NAME,
        "tagline": APP_TAGLINE,
        "version": APP_VERSION,
        "credits": _filtered_credits(),
        "engine": {
            "yt_dlp_available": True,
            "ffmpeg_available": bool(eng.get("ffmpeg_available")),
        },
        "limits": {
            "max_batch_urls": MAX_BATCH_URLS,
        },
        "platforms": [
            {
                "id": p["id"],
                "name": p["name"],
                "color": p["color"],
                "types": p["types"],
                "example": p["example"],
                "note": p["note"],
            }
            for p in PLATFORMS
        ],
    }


@app.post("/api/extract-links")
def api_extract_links(request: Request, payload: ExtractLinksRequest) -> dict[str, Any]:
    _enforce_rate_limit(request, "extract_links", limit=30)
    urls = extract_urls(payload.text, limit=MAX_BATCH_URLS)
    return {
        "links": [
            {
                "url": u,
                "platform": detect_platform(u)["id"],
                "platform_name": detect_platform(u)["name"],
            }
            for u in urls
        ]
    }


@app.post("/api/inspect")
async def api_inspect(request: Request, payload: InspectRequest) -> dict[str, Any]:
    _enforce_rate_limit(request, "inspect", limit=30)
    try:
        result = await asyncio.to_thread(inspect_url, payload.url)
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        logger.exception("Unhandled error during /api/inspect")
        raise HTTPException(status_code=500, detail="Could not inspect this link right now. Please try again.")


@app.post("/api/download")
def api_download(request: Request, payload: DownloadRequest) -> dict[str, Any]:
    client_ip = _enforce_rate_limit(request, "download", limit=20)
    if payload.trim_start is not None and payload.trim_end is not None and payload.trim_end <= payload.trim_start:
        raise HTTPException(status_code=400, detail="Trim end time must be greater than start time.")
    try:
        clean_url = validate_public_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        job = manager.create_job(
            url=clean_url,
            mode=payload.mode,
            options=payload.model_dump(exclude={"url", "mode"}),
            client_ip=client_ip,
        )
    except JobLimitError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    return job.to_dict()


@app.post("/api/batch")
def api_batch(request: Request, payload: BatchRequest) -> dict[str, Any]:
    client_ip = _enforce_rate_limit(request, "batch", limit=8)
    raw_list: list[str] = []
    if payload.urls:
        raw_list.extend(payload.urls[:MAX_BATCH_URLS])
    if payload.text:
        raw_list.extend(extract_urls(payload.text, limit=MAX_BATCH_URLS))

    cleaned: list[str] = []
    rejected: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw_list[: MAX_BATCH_URLS * 2]:
        if len(cleaned) >= MAX_BATCH_URLS:
            break
        if not isinstance(item, str):
            continue
        try:
            u = validate_public_url(item)
            if u not in seen:
                seen.add(u)
                cleaned.append(u)
        except ValueError as exc:
            rejected.append({"url": item[:120], "reason": str(exc)})

    if not cleaned:
        raise HTTPException(status_code=400, detail="No valid public links were found in your batch input.")

    try:
        batch_id, jobs = manager.create_batch(
            urls=cleaned,
            mode=payload.mode,
            options={
                "quality": payload.quality,
                "audio_format": payload.audio_format,
                "compress": payload.compress,
            },
            client_ip=client_ip,
        )
    except JobLimitError as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    return {
        "batch_id": batch_id,
        "jobs": [j.to_dict() for j in jobs],
        "rejected": rejected,
    }


@app.get("/api/jobs/{job_id}")
def api_job_status(request: Request, job_id: str) -> dict[str, Any]:
    _enforce_rate_limit(request, "default", limit=180)
    _validate_id(job_id, "Job")
    job = manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found or expired.")
    return job.to_dict()


@app.get("/api/jobs/{job_id}/events")
async def api_job_events(job_id: str, request: Request) -> StreamingResponse:
    _enforce_rate_limit(request, "events", limit=20)
    _validate_id(job_id, "Job")
    job = manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found or expired.")

    async def event_stream():
        last_payload = ""
        deadline = time.monotonic() + MAX_SSE_SECONDS
        try:
            while time.monotonic() < deadline:
                if await request.is_disconnected():
                    break
                current = manager.get_job(job_id)
                if not current:
                    yield f"event: error\ndata: {json.dumps({'detail': 'Job expired'})}\n\n"
                    break
                data = current.to_dict()
                encoded = json.dumps(data)
                if encoded != last_payload:
                    last_payload = encoded
                    yield f"data: {encoded}\n\n"
                if current.status in {"completed", "failed", "cancelled"}:
                    break
                await asyncio.sleep(0.35)
        except asyncio.CancelledError:
            return

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/jobs/{job_id}/cancel")
def api_job_cancel(request: Request, job_id: str) -> dict[str, Any]:
    _enforce_rate_limit(request, "default", limit=120)
    _validate_id(job_id, "Job")
    job = manager.cancel_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return job.to_dict()


def _safe_ascii_filename(raw_name: str, fallback: str) -> str:
    cleaned = raw_name.encode("ascii", "ignore").decode("ascii")
    cleaned = _HEADER_BAD_CHARS_RE.sub("", cleaned).strip()
    return cleaned or fallback


@app.get("/api/jobs/{job_id}/file")
def api_job_file(request: Request, job_id: str) -> FileResponse:
    _enforce_rate_limit(request, "default", limit=120)
    _validate_id(job_id, "Job")
    job = manager.get_job(job_id)
    if not job or job.status != "completed" or not job.file_path:
        raise HTTPException(status_code=404, detail="File not ready or expired.")

    file_path = Path(job.file_path).resolve()
    root = DOWNLOAD_DIR.resolve()
    if not file_path.is_relative_to(root) or not file_path.is_file():
        raise HTTPException(status_code=404, detail="File no longer available.")

    safe_name = job.filename or file_path.name
    encoded_name = quote(safe_name)
    ascii_name = _safe_ascii_filename(safe_name, "clipvault_download")
    return FileResponse(
        path=file_path,
        media_type=job.mime or "application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded_name}",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _read_file_chunk_sync(file_path: Path, offset: int, length: int) -> tuple[bytes, int, int, bool]:
    total_size = file_path.stat().st_size
    safe_offset = max(0, min(offset, total_size))
    safe_length = max(1, min(length, 3 * 1024 * 1024))  # Cap chunk at 3 MB for proxy compatibility
    with file_path.open("rb") as fh:
        fh.seek(safe_offset)
        data = fh.read(safe_length)
    next_offset = safe_offset + len(data)
    has_more = next_offset < total_size
    return data, total_size, safe_offset, has_more


async def _serve_file_chunk(file_path: Path, offset: int, length: int, mime: str, filename: str) -> Response:
    async with _get_chunk_semaphore():
        try:
            data, total_size, safe_offset, has_more = await asyncio.to_thread(
                _read_file_chunk_sync, file_path, offset, length
            )
        except (FileNotFoundError, OSError):
            raise HTTPException(status_code=404, detail="File no longer available.")
    next_offset = safe_offset + len(data)
    return Response(
        content=data,
        media_type=mime or "application/octet-stream",
        headers={
            "X-Total-Size": str(total_size),
            "X-Offset": str(safe_offset),
            "X-Chunk-Size": str(len(data)),
            "X-Next-Offset": str(next_offset),
            "X-Has-More": "true" if has_more else "false",
            "X-Filename": quote(filename),
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.get("/api/jobs/{job_id}/chunk")
async def api_job_chunk(
    request: Request,
    job_id: str,
    offset: int = Query(default=0, ge=0),
    length: int = Query(default=2_500_000, ge=1024, le=3_145_728),
) -> Response:
    """Serve a byte chunk (<=3 MB) so large videos save completely even behind 4 MB response caps."""
    _enforce_rate_limit(request, "chunk", limit=240)
    _validate_id(job_id, "Job")
    job = manager.get_job(job_id)
    if not job or job.status != "completed" or not job.file_path:
        raise HTTPException(status_code=404, detail="File not ready or expired.")

    file_path = Path(job.file_path).resolve()
    root = DOWNLOAD_DIR.resolve()
    if not file_path.is_relative_to(root) or not file_path.is_file():
        raise HTTPException(status_code=404, detail="File no longer available.")

    return await _serve_file_chunk(
        file_path=file_path,
        offset=offset,
        length=length,
        mime=job.mime or "application/octet-stream",
        filename=job.filename or file_path.name,
    )


@app.get("/api/batch/{batch_id}")
def api_batch_status(request: Request, batch_id: str) -> dict[str, Any]:
    _enforce_rate_limit(request, "default", limit=180)
    _validate_id(batch_id, "Batch")
    jobs = manager.get_batch_jobs(batch_id)
    if not jobs:
        raise HTTPException(status_code=404, detail="Batch not found or expired.")
    return {"batch_id": batch_id, "jobs": [j.to_dict() for j in jobs]}


@app.get("/api/batch/{batch_id}/zip")
def api_batch_zip(request: Request, batch_id: str) -> FileResponse:
    _enforce_rate_limit(request, "default", limit=60)
    _validate_id(batch_id, "Batch")
    try:
        zip_path = manager.build_batch_zip(batch_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError:
        raise HTTPException(status_code=500, detail="Could not build batch ZIP archive.")
    return FileResponse(
        path=zip_path,
        media_type="application/zip",
        filename=f"ClipVault_batch_{batch_id}.zip",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@app.get("/api/batch/{batch_id}/chunk")
async def api_batch_chunk(
    request: Request,
    batch_id: str,
    offset: int = Query(default=0, ge=0),
    length: int = Query(default=2_500_000, ge=1024, le=3_145_728),
) -> Response:
    """Serve batch ZIP in <=3 MB chunks so multi-video ZIPs never truncate behind 4 MB proxies."""
    _enforce_rate_limit(request, "chunk", limit=240)
    _validate_id(batch_id, "Batch")
    if offset == 0:
        try:
            zip_path = await asyncio.to_thread(manager.build_batch_zip, batch_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError:
            raise HTTPException(status_code=500, detail="Could not build batch ZIP archive.")
    else:
        zip_path = manager.get_batch_zip_path(batch_id)
    if not zip_path or not zip_path.is_file():
        raise HTTPException(status_code=404, detail="Batch ZIP not found or expired.")
    return await _serve_file_chunk(
        file_path=zip_path.resolve(),
        offset=offset,
        length=length,
        mime="application/zip",
        filename=f"ClipVault_batch_{batch_id}.zip",
    )


@app.get("/api/thumb")
async def api_thumb(request: Request, url: str = Query(..., min_length=8, max_length=2048)) -> Response:
    """Safe thumbnail proxy with per-hop SSRF validation, raster allowlist, and bounded streaming."""
    _enforce_rate_limit(request, "thumb", limit=60)
    try:
        current_url = await asyncio.to_thread(validate_public_url, url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    sem = _get_thumb_semaphore()
    await sem.acquire()
    client = httpx.AsyncClient(timeout=12.0, follow_redirects=False, headers=COMMON_HEADERS)
    stream_ctx = None
    resp = None
    released = False

    async def _cleanup() -> None:
        nonlocal released
        if released:
            return
        released = True
        try:
            if stream_ctx is not None:
                await stream_ctx.__aexit__(None, None, None)
        finally:
            await client.aclose()
            sem.release()

    try:
        for _ in range(MAX_REDIRECTS + 1):
            stream_ctx = client.stream("GET", current_url)
            resp = await stream_ctx.__aenter__()
            if resp.status_code in {301, 302, 303, 307, 308}:
                location = resp.headers.get("location", "")
                await stream_ctx.__aexit__(None, None, None)
                stream_ctx = None
                resp = None
                try:
                    current_url = await asyncio.to_thread(resolve_safe_redirect_url, current_url, location)
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail=str(exc)) from exc
                continue
            break
        else:
            raise HTTPException(status_code=502, detail="Too many redirects while loading preview image.")

        if resp is None or resp.status_code != 200:
            raise HTTPException(status_code=502, detail="Could not load preview image.")

        content_type = resp.headers.get("content-type", "").split(";")[0].strip().lower()
        if content_type not in ALLOWED_IMAGE_CONTENT_TYPES:
            raise HTTPException(status_code=400, detail="Remote URL did not return a supported raster image.")

        content_length = resp.headers.get("content-length")
        if content_length and content_length.isdigit() and int(content_length) > MAX_THUMB_BYTES:
            raise HTTPException(status_code=413, detail="Preview image too large.")

        async def body_stream():
            total = 0
            try:
                async for chunk in resp.aiter_bytes():
                    total += len(chunk)
                    if total > MAX_THUMB_BYTES:
                        break
                    yield chunk
            finally:
                await _cleanup()

        return StreamingResponse(
            body_stream(),
            media_type=content_type,
            headers={
                "Cache-Control": "public, max-age=1800",
                "X-Content-Type-Options": "nosniff",
            },
        )
    except HTTPException:
        await _cleanup()
        raise
    except Exception:
        logger.debug("Thumbnail proxy fetch failed", exc_info=True)
        await _cleanup()
        raise HTTPException(status_code=502, detail="Thumbnail fetch failed.")


@lru_cache(maxsize=64)
def _render_qr_cached(upi_id: str, payee: str, amount_key: str, note: str) -> tuple[bytes, str]:
    amount_val = float(amount_key) if amount_key else None
    uri = _build_upi_uri(upi_id=upi_id, payee_name=payee, amount=amount_val, note=note)
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=2,
    )
    qr.add_data(uri)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#1D1D1F", back_color="#FFFFFF")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue(), uri


def _make_donate_qr_png(am: float | None, tn: str) -> tuple[bytes, str]:
    donate = CREDITS.get("donate") or {}
    upi_id = (donate.get("upi_id") or "").strip()
    if not upi_id:
        raise HTTPException(status_code=404, detail="UPI donation is not configured.")
    payee = (donate.get("payee_name") or CREDITS["developer"]).strip()
    amount_key = ""
    if am is not None and am > 0:
        amount_key = f"{am:.0f}" if am == int(am) else f"{am:.2f}"
    clean_note = (tn or "Support ClipVault").strip()[:50]
    try:
        return _render_qr_cached(upi_id, payee, amount_key, clean_note)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/upi-qr")
def api_upi_qr(
    request: Request,
    am: float | None = Query(default=None, gt=0, le=100000),
    tn: str = Query(default="Support ClipVault", max_length=50),
) -> Response:
    """Generate a scannable NPCI UPI QR PNG strictly for the configured payee UPI ID."""
    _enforce_rate_limit(request, "qr", limit=30)
    png_bytes, _ = _make_donate_qr_png(am, tn)
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={
            "Cache-Control": "public, max-age=300",
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.get("/api/donate-qr")
def api_donate_qr(
    request: Request,
    am: float | None = Query(default=None, gt=0, le=100000),
    tn: str = Query(default="Support ClipVault", max_length=50),
) -> dict[str, str]:
    """Return scannable UPI QR as a base64 PNG data URL alongside the upi:// link."""
    _enforce_rate_limit(request, "qr", limit=30)
    png_bytes, uri = _make_donate_qr_png(am, tn)
    encoded = base64.b64encode(png_bytes).decode("ascii")
    return {"uri": uri, "image": f"data:image/png;base64,{encoded}"}


@app.exception_handler(RequestValidationError)
async def safe_validation_error(_request: Request, exc: RequestValidationError):
    clean_errors = []
    for err in exc.errors():
        clean_errors.append(
            {
                "loc": err.get("loc", ()),
                "msg": err.get("msg", "Invalid input"),
                "type": err.get("type", "value_error"),
            }
        )
    return JSONResponse(status_code=422, content={"detail": clean_errors})


@app.exception_handler(404)
async def spa_fallback(request: Request, exc: HTTPException):
    if request.url.path.startswith("/api/") or (not ENABLE_API_DOCS and request.url.path == "/openapi.json"):
        return JSONResponse(status_code=404, content={"detail": exc.detail or "Not found"})
    index_file = FRONTEND_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    return JSONResponse(status_code=404, content={"detail": "Frontend missing"})


# Static assets & PWA files
@app.get("/sw.js")
def service_worker() -> FileResponse:
    return FileResponse(
        FRONTEND_DIR / "sw.js",
        media_type="application/javascript",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/manifest.webmanifest")
def manifest() -> FileResponse:
    return FileResponse(
        FRONTEND_DIR / "manifest.webmanifest",
        media_type="application/manifest+json",
    )


if FRONTEND_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", "8080"))
    uvicorn.run("backend.main:app", host="0.0.0.0", port=port)


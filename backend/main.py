"""FastAPI server for ClipVault API, safe media thumbnail proxy, and PWA frontend."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import mimetypes
import os
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote

import httpx
import qrcode
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import (
    APP_NAME,
    APP_TAGLINE,
    APP_VERSION,
    CREDITS,
    DOWNLOAD_DIR,
    FRONTEND_DIR,
    MAX_BATCH_URLS,
    MAX_THUMB_BYTES,
)
from .downloader import COMMON_HEADERS, get_engine_info, inspect_url
from .jobs import manager
from .platforms import PLATFORMS, detect_platform, extract_urls, validate_public_url

mimetypes.add_type("application/manifest+json", ".webmanifest")

app = FastAPI(title=APP_NAME, version=APP_VERSION, docs_url="/api/docs")

_raw_cors = os.environ.get("CLIPVAULT_CORS_ORIGINS", "*").strip()
_cors_origins = [o.strip() for o in _raw_cors.split(",") if o.strip()] or ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=[
        "X-Total-Size",
        "X-Offset",
        "X-Chunk-Size",
        "X-Next-Offset",
        "X-Has-More",
        "X-Filename",
    ],
)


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
    trim_start: float | None = Field(default=None, ge=0)
    trim_end: float | None = Field(default=None, ge=0)
    gif_fps: int = Field(default=12, ge=6, le=20)
    gif_width: int = Field(default=480, ge=240, le=720)
    subtitle_lang: str = Field(default="en", max_length=20)
    selected_indices: list[int] | None = None


class BatchRequest(BaseModel):
    text: str | None = Field(default=None, max_length=25000)
    urls: list[str] | None = None
    mode: Literal["video", "audio"] = "video"
    quality: str = Field(default="best", max_length=16)
    audio_format: Literal["mp3_320", "mp3_192", "mp3_128", "m4a", "wav"] = "mp3_192"
    compress: Literal["none", "balanced", "small"] = "none"


def _build_upi_uri(upi_id: str, payee_name: str, amount: float | None = None, note: str = "Support ClipVault") -> str:
    clean_note = (note or "Support ClipVault").strip()[:50]
    params = [
        f"pa={upi_id.strip()}",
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
def meta() -> dict[str, Any]:
    return {
        "name": APP_NAME,
        "tagline": APP_TAGLINE,
        "version": APP_VERSION,
        "credits": _filtered_credits(),
        "engine": get_engine_info(),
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
def api_extract_links(payload: ExtractLinksRequest) -> dict[str, Any]:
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
async def api_inspect(payload: InspectRequest) -> dict[str, Any]:
    try:
        result = await asyncio.to_thread(inspect_url, payload.url)
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Unexpected error: {exc}") from exc


@app.post("/api/download")
def api_download(payload: DownloadRequest) -> dict[str, Any]:
    try:
        clean_url = validate_public_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    job = manager.create_job(
        url=clean_url,
        mode=payload.mode,
        options=payload.model_dump(exclude={"url", "mode"}),
    )
    return job.to_dict()


@app.post("/api/batch")
def api_batch(payload: BatchRequest) -> dict[str, Any]:
    raw_list: list[str] = []
    if payload.urls:
        raw_list.extend(payload.urls)
    if payload.text:
        raw_list.extend(extract_urls(payload.text, limit=MAX_BATCH_URLS))

    cleaned: list[str] = []
    rejected: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw_list:
        if len(cleaned) >= MAX_BATCH_URLS:
            break
        try:
            u = validate_public_url(item)
            if u not in seen:
                seen.add(u)
                cleaned.append(u)
        except ValueError as exc:
            rejected.append({"url": item[:120], "reason": str(exc)})

    if not cleaned:
        raise HTTPException(status_code=400, detail="No valid public links were found in your batch input.")

    batch_id, jobs = manager.create_batch(
        urls=cleaned,
        mode=payload.mode,
        options={
            "quality": payload.quality,
            "audio_format": payload.audio_format,
            "compress": payload.compress,
        },
    )
    return {
        "batch_id": batch_id,
        "jobs": [j.to_dict() for j in jobs],
        "rejected": rejected,
    }


@app.get("/api/jobs/{job_id}")
def api_job_status(job_id: str) -> dict[str, Any]:
    job = manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found or expired.")
    return job.to_dict()


@app.get("/api/jobs/{job_id}/events")
async def api_job_events(job_id: str, request: Request) -> StreamingResponse:
    job = manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found or expired.")

    async def event_stream():
        last_payload = ""
        while True:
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

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/jobs/{job_id}/cancel")
def api_job_cancel(job_id: str) -> dict[str, Any]:
    job = manager.cancel_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return job.to_dict()


@app.get("/api/jobs/{job_id}/file")
def api_job_file(job_id: str) -> FileResponse:
    job = manager.get_job(job_id)
    if not job or job.status != "completed" or not job.file_path:
        raise HTTPException(status_code=404, detail="File not ready or expired.")

    file_path = Path(job.file_path).resolve()
    root = DOWNLOAD_DIR.resolve()
    if not str(file_path).startswith(str(root)) or not file_path.is_file():
        raise HTTPException(status_code=404, detail="File no longer available.")

    safe_name = job.filename or file_path.name
    encoded_name = quote(safe_name)
    ascii_name = safe_name.encode("ascii", "ignore").decode("ascii") or file_path.name
    return FileResponse(
        path=file_path,
        media_type=job.mime or "application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded_name}",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _serve_file_chunk(file_path: Path, offset: int, length: int, mime: str, filename: str) -> Response:
    total_size = file_path.stat().st_size
    safe_offset = max(0, min(offset, total_size))
    safe_length = max(1, min(length, 3 * 1024 * 1024))  # Cap chunk at 3 MB for proxy compatibility
    with file_path.open("rb") as fh:
        fh.seek(safe_offset)
        data = fh.read(safe_length)
    next_offset = safe_offset + len(data)
    has_more = next_offset < total_size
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
def api_job_chunk(
    job_id: str,
    offset: int = Query(default=0, ge=0),
    length: int = Query(default=2_500_000, ge=1024, le=3_145_728),
) -> Response:
    """Serve a byte chunk (<=3 MB) so large videos save completely even behind 4 MB response caps."""
    job = manager.get_job(job_id)
    if not job or job.status != "completed" or not job.file_path:
        raise HTTPException(status_code=404, detail="File not ready or expired.")

    file_path = Path(job.file_path).resolve()
    root = DOWNLOAD_DIR.resolve()
    if not str(file_path).startswith(str(root)) or not file_path.is_file():
        raise HTTPException(status_code=404, detail="File no longer available.")

    return _serve_file_chunk(
        file_path=file_path,
        offset=offset,
        length=length,
        mime=job.mime or "application/octet-stream",
        filename=job.filename or file_path.name,
    )


@app.get("/api/batch/{batch_id}")
def api_batch_status(batch_id: str) -> dict[str, Any]:
    jobs = manager.get_batch_jobs(batch_id)
    if not jobs:
        raise HTTPException(status_code=404, detail="Batch not found or expired.")
    return {"batch_id": batch_id, "jobs": [j.to_dict() for j in jobs]}


@app.get("/api/batch/{batch_id}/zip")
def api_batch_zip(batch_id: str) -> FileResponse:
    try:
        zip_path = manager.build_batch_zip(batch_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return FileResponse(
        path=zip_path,
        media_type="application/zip",
        filename=f"ClipVault_batch_{batch_id}.zip",
        headers={"X-Content-Type-Options": "nosniff"},
    )


@app.get("/api/batch/{batch_id}/chunk")
def api_batch_chunk(
    batch_id: str,
    offset: int = Query(default=0, ge=0),
    length: int = Query(default=2_500_000, ge=1024, le=3_145_728),
) -> Response:
    """Serve batch ZIP in <=3 MB chunks so multi-video ZIPs never truncate behind 4 MB proxies."""
    try:
        zip_path = manager.build_batch_zip(batch_id) if offset == 0 else (DOWNLOAD_DIR / f"batch_{batch_id}.zip")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not zip_path.is_file():
        raise HTTPException(status_code=404, detail="Batch ZIP not found or expired.")
    return _serve_file_chunk(
        file_path=zip_path.resolve(),
        offset=offset,
        length=length,
        mime="application/zip",
        filename=f"ClipVault_batch_{batch_id}.zip",
    )


@app.get("/api/thumb")
async def api_thumb(url: str = Query(..., min_length=8, max_length=2048)) -> Response:
    """Safe thumbnail proxy so social CDN hotlink rules do not break previews."""
    try:
        clean_url = validate_public_url(url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=True, headers=COMMON_HEADERS) as client:
            async with client.stream("GET", clean_url) as resp:
                if resp.status_code != 200:
                    raise HTTPException(status_code=502, detail="Could not load preview image.")
                content_type = resp.headers.get("content-type", "").split(";")[0].strip().lower()
                if not content_type.startswith("image/"):
                    raise HTTPException(status_code=400, detail="Remote URL did not return an image.")
                chunks: list[bytes] = []
                total = 0
                async for chunk in resp.aiter_bytes():
                    total += len(chunk)
                    if total > MAX_THUMB_BYTES:
                        raise HTTPException(status_code=413, detail="Preview image too large.")
                    chunks.append(chunk)
                return Response(
                    content=b"".join(chunks),
                    media_type=content_type,
                    headers={
                        "Cache-Control": "public, max-age=1800",
                        "X-Content-Type-Options": "nosniff",
                    },
                )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail="Thumbnail fetch failed.") from exc


@app.get("/api/upi-qr")
def api_upi_qr(
    am: float | None = Query(default=None, gt=0, le=100000),
    tn: str = Query(default="Support ClipVault", max_length=50),
) -> Response:
    """Generate a scannable NPCI UPI QR PNG strictly for the configured payee UPI ID."""
    png_bytes, _ = _make_donate_qr_png(am, tn)
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={
            "Cache-Control": "public, max-age=300",
            "X-Content-Type-Options": "nosniff",
        },
    )


def _make_donate_qr_png(am: float | None, tn: str) -> tuple[bytes, str]:
    donate = CREDITS.get("donate") or {}
    upi_id = (donate.get("upi_id") or "").strip()
    if not upi_id:
        raise HTTPException(status_code=404, detail="UPI donation is not configured.")
    payee = donate.get("payee_name") or CREDITS["developer"]
    uri = _build_upi_uri(upi_id=upi_id, payee_name=payee, amount=am, note=tn)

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


@app.get("/api/donate-qr")
def api_donate_qr(
    am: float | None = Query(default=None, gt=0, le=100000),
    tn: str = Query(default="Support ClipVault", max_length=50),
) -> dict[str, str]:
    """Return scannable UPI QR as a base64 PNG data URL alongside the upi:// link."""
    png_bytes, uri = _make_donate_qr_png(am, tn)
    encoded = base64.b64encode(png_bytes).decode("ascii")
    return {"uri": uri, "image": f"data:image/png;base64,{encoded}"}


@app.exception_handler(404)
async def spa_fallback(request: Request, exc: HTTPException):
    if request.url.path.startswith("/api/"):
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


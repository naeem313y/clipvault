"""Real yt-dlp + ffmpeg inspection, extraction, trimming, compression, and GIF engine."""

from __future__ import annotations

import io
import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
import time
import zipfile
from pathlib import Path
from typing import Any, Callable

import httpx
from PIL import Image, UnidentifiedImageError
import yt_dlp

from .config import (
    ALLOWED_IMAGE_CONTENT_TYPES,
    COOKIES_FILE,
    ENABLE_REMOTE_YTDLP_JS,
    FFMPEG_TIMEOUT_SECONDS,
    MAX_BATCH_ZIP_BYTES,
    MAX_DOWNLOAD_BYTES,
    MAX_GIF_DURATION_SECONDS,
    MAX_MEDIA_DURATION_SECONDS,
    MAX_MULTI_ITEMS,
    MAX_REDIRECTS,
    MAX_THUMB_BYTES,
    REQUEST_TIMEOUT_SECONDS,
)
from .platforms import (
    SUBTITLE_LANG_RE,
    detect_platform,
    extract_instagram_username,
    normalize_media_url,
    resolve_safe_redirect_url,
    validate_public_url,
)

logger = logging.getLogger("clipvault.downloader")
Image.MAX_IMAGE_PIXELS = 40_000_000  # Defend against image decompression bombs

HASHTAG_RE = re.compile(r"#([\w\u0900-\u097F]+)")
SAFE_STEM_RE = re.compile(r"[^\w\-. ]+", re.UNICODE)

COMMON_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}


class JobCancelledError(RuntimeError):
    """Raised when a user cancels an active download job."""


def _ffmpeg_bin() -> str | None:
    system_ff = shutil.which("ffmpeg")
    if system_ff:
        return system_ff
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception as exc:
        logger.debug("imageio-ffmpeg unavailable: %s", exc)
        return None


def has_ffmpeg() -> bool:
    return _ffmpeg_bin() is not None


def get_engine_info() -> dict[str, Any]:
    ff_bin = _ffmpeg_bin()
    ffmpeg_ok = ff_bin is not None
    ffmpeg_ver = None
    if ffmpeg_ok and ff_bin:
        try:
            proc = subprocess.run(
                [ff_bin, "-version"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            first_line = (proc.stdout or "").splitlines()[0] if proc.stdout else ""
            ffmpeg_ver = first_line.strip()
        except Exception as exc:
            logger.debug("Failed to probe ffmpeg version: %s", exc)
            ffmpeg_ver = "available"
    return {
        "yt_dlp_version": yt_dlp.version.__version__,
        "ffmpeg_available": ffmpeg_ok,
        "ffmpeg_version": ffmpeg_ver,
        "cookies_configured": bool(COOKIES_FILE and Path(COOKIES_FILE).is_file()),
    }


def sanitize_filename(name: str, fallback: str = "clipvault_media", max_len: int = 80) -> str:
    cleaned = SAFE_STEM_RE.sub("", (name or "")).strip(" ._")
    cleaned = re.sub(r"\s+", " ", cleaned)
    if not cleaned:
        cleaned = fallback
    return cleaned[:max_len].strip(" ._") or fallback


def extract_hashtags(text: str) -> list[str]:
    seen: set[str] = set()
    tags: list[str] = []
    for tag in HASHTAG_RE.findall(text or ""):
        key = tag.lower()
        if key not in seen:
            seen.add(key)
            tags.append(f"#{tag}")
        if len(tags) >= 30:
            break
    return tags


def friendly_yt_dlp_error(exc: Exception, platform_name: str = "this site") -> str:
    msg = str(exc)
    low = msg.lower()
    if "private" in low:
        return f"This {platform_name} item is private. Only public links can be saved."
    if platform_name == "YouTube" and any(k in low for k in ["403", "forbidden", "po token", "po_token", "sabr", "login required", "sign in to confirm", "cookies"]):
        return (
            "YouTube temporarily restricted automated downloads for this video on our cloud server. "
            "Try another link, or check back shortly — Instagram, Facebook, X, Reddit, and other public platforms continue to work normally."
        )
    if any(k in low for k in ["403", "forbidden"]):
        return f"{platform_name} temporarily denied access to this link. Please make sure it is public and try again shortly."
    if any(k in low for k in ["login required", "sign in to confirm", "cookies", "requested content is not available"]):
        return f"{platform_name} requires sign-in for this item. Only public posts and reels can be saved here."
    if "unsupported url" in low:
        return "This link format is not supported yet. Try pasting a direct reel, post, video, or clip URL."
    if "video unavailable" in low or "has been removed" in low or "404" in low or "not found" in low:
        return f"This {platform_name} link is unavailable or may have been deleted."
    if "geo" in low or "country" in low:
        return "This video is region-restricted by the uploader."
    if "rate" in low or "429" in low or "too many requests" in low:
        return f"{platform_name} temporarily rate-limited requests. Please wait a moment and try again."
    if "timed out" in low or "timeout" in low:
        return "The request timed out while contacting the source platform. Please try again."
    # Log full error server-side; never reflect raw internals/paths to clients.
    clean = re.sub(r"\x1b\[[0-9;]*m", "", msg)
    logger.warning("yt-dlp error (%s): %s", platform_name, clean[:400])
    return f"Unable to process this {platform_name} link. Make sure it is public and supported."


def _media_match_filter(info_dict: dict[str, Any], *, incomplete: bool = False) -> str | None:
    if incomplete:
        return None
    if info_dict.get("is_live"):
        return "Live streams are not supported."
    duration = info_dict.get("duration")
    if isinstance(duration, (int, float)) and duration > MAX_MEDIA_DURATION_SECONDS:
        return f"Media exceeds the maximum allowed duration ({MAX_MEDIA_DURATION_SECONDS // 60} minutes)."
    return None


def _base_ydl_opts() -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "no_color": True,
        "socket_timeout": REQUEST_TIMEOUT_SECONDS,
        "retries": 2,
        "extractor_retries": 2,
        "fragment_retries": 2,
        "geo_bypass": True,
        "restrictfilenames": True,
        "max_filesize": MAX_DOWNLOAD_BYTES,
        "match_filter": _media_match_filter,
        "allowed_extractors": ["default", "-generic"],
    }
    node_path = shutil.which("node")
    if node_path and ENABLE_REMOTE_YTDLP_JS:
        opts["js_runtimes"] = {"node": {"path": node_path}}
        opts["remote_components"] = ["ejs:github"]
    ff_bin = _ffmpeg_bin()
    if ff_bin:
        opts["ffmpeg_location"] = ff_bin
    if COOKIES_FILE and Path(COOKIES_FILE).is_file():
        opts["cookiefile"] = COOKIES_FILE
    return opts


def _estimate_size_bytes(fmt: dict[str, Any], duration: float | None) -> int | None:
    size = fmt.get("filesize") or fmt.get("filesize_approx")
    if size and isinstance(size, (int, float)) and size > 0:
        return int(size)
    tbr = fmt.get("tbr")
    if tbr and duration and duration > 0:
        return int((float(tbr) * 1000 / 8) * float(duration))
    return None


def _build_quality_options(formats: list[dict[str, Any]], duration: float | None) -> list[dict[str, Any]]:
    if not formats:
        return [
            {
                "key": "best",
                "label": "Best Available",
                "height": None,
                "ext": "mp4",
                "fps": None,
                "filesize": None,
                "note": "Auto-select highest quality",
            }
        ]

    video_fmts = [
        f
        for f in formats
        if (f.get("vcodec") not in (None, "none")) and (f.get("height") or f.get("resolution"))
    ]
    audio_fmts = [
        f for f in formats if f.get("acodec") not in (None, "none") and f.get("vcodec") in (None, "none")
    ]
    best_audio_size = max(
        (_estimate_size_bytes(f, duration) or 0 for f in audio_fmts),
        default=0,
    )

    by_height: dict[int, dict[str, Any]] = {}
    for f in video_fmts:
        h = f.get("height")
        w = f.get("width")
        if not h or not isinstance(h, int) or h < 144:
            continue
        is_portrait = bool(w and isinstance(w, int) and h > w)
        display_res = w if is_portrait else h
        has_audio = f.get("acodec") not in (None, "none")
        est = _estimate_size_bytes(f, duration)
        if est and not has_audio and best_audio_size:
            est += best_audio_size
        score = (
            1 if (f.get("ext") == "mp4") else 0,
            1 if has_audio else 0,
            f.get("fps") or 0,
            f.get("tbr") or 0,
        )
        prev = by_height.get(h)
        if not prev or score > prev["_score"]:
            by_height[h] = {
                "height": h,
                "display_res": display_res,
                "is_portrait": is_portrait,
                "ext": "mp4",
                "fps": int(round(f["fps"])) if f.get("fps") else None,
                "filesize": est,
                "codec": (f.get("vcodec") or "").split(".")[0] or None,
                "has_audio": has_audio,
                "_score": score,
            }

    if not by_height:
        return [
            {
                "key": "best",
                "label": "Best Available",
                "height": None,
                "ext": "mp4",
                "fps": None,
                "filesize": None,
                "note": "Original stream",
            }
        ]

    # Map real heights onto clean buckets so UI stays crisp
    bucket_names = [
        (2160, "4K Ultra HD"),
        (1440, "2K QHD"),
        (1080, "1080p Full HD"),
        (720, "720p HD"),
        (480, "480p SD"),
        (360, "360p Compact"),
        (240, "240p Saver"),
    ]
    sorted_heights = sorted(by_height.keys(), reverse=True)
    options: list[dict[str, Any]] = []
    seen_heights: set[int] = set()

    # Always offer "Best" at top
    top = by_height[sorted_heights[0]]
    top_res = top.get("display_res") or top["height"]
    top_orient = " · Vertical" if top.get("is_portrait") else ""
    options.append(
        {
            "key": "best",
            "label": "Best Quality",
            "height": top["height"],
            "ext": "mp4",
            "fps": top["fps"],
            "filesize": top["filesize"],
            "note": f"Up to {top_res}p{top_orient}" + (f" · {top['fps']} fps" if top["fps"] and top["fps"] > 30 else ""),
        }
    )

    # Pick exact heights matching standard tiers or actual unique heights
    for target, title in bucket_names:
        match_h = next((h for h in sorted_heights if abs(h - target) <= 60 and h not in seen_heights), None)
        if match_h is not None:
            seen_heights.add(match_h)
            entry = by_height[match_h]
            options.append(
                {
                    "key": str(match_h),
                    "label": title if abs(match_h - target) <= 10 else f"{match_h}p",
                    "height": match_h,
                    "ext": "mp4",
                    "fps": entry["fps"],
                    "filesize": entry["filesize"],
                    "note": (f"{entry['fps']} fps · " if entry["fps"] and entry["fps"] > 30 else "")
                    + ("MP4 + Audio" if has_ffmpeg() or entry["has_audio"] else "Direct MP4"),
                }
            )

    if len(options) == 1:
        for h in sorted_heights[:5]:
            entry = by_height[h]
            options.append(
                {
                    "key": str(h),
                    "label": f"{h}p",
                    "height": h,
                    "ext": "mp4",
                    "fps": entry["fps"],
                    "filesize": entry["filesize"],
                    "note": "MP4",
                }
            )

    return options


def _extract_subtitles(info: dict[str, Any]) -> list[dict[str, Any]]:
    subs = info.get("subtitles") or {}
    auto_subs = info.get("automatic_captions") or {}
    found: list[dict[str, Any]] = []
    seen: set[str] = set()

    preferred = ["en", "hi", "en-US", "en-GB", "en-orig"]
    for source_name, table in [("manual", subs), ("auto", auto_subs)]:
        keys = [k for k in preferred if k in table] + [k for k in sorted(table.keys()) if k not in preferred]
        for lang in keys:
            if lang in seen or len(found) >= 8:
                continue
            entries = table.get(lang) or []
            if not entries:
                continue
            seen.add(lang)
            label_prefix = "" if source_name == "manual" else " (Auto)"
            found.append(
                {
                    "lang": lang,
                    "label": f"{lang}{label_prefix}",
                    "auto": source_name == "auto",
                }
            )
    return found


def _inspect_instagram_profile(username: str, url: str) -> dict[str, Any]:
    """Best-effort public Instagram profile avatar metadata fetch."""
    api_url = f"https://www.instagram.com/api/v1/users/web_profile_info/?username={username}"
    headers = {
        **COMMON_HEADERS,
        "X-IG-App-ID": "936619743392459",
        "Referer": f"https://www.instagram.com/{username}/",
    }
    try:
        current_url = api_url
        with httpx.Client(timeout=15.0, follow_redirects=False) as client:
            resp = None
            for _ in range(MAX_REDIRECTS + 1):
                candidate = client.get(current_url, headers=headers)
                if candidate.status_code in {301, 302, 303, 307, 308}:
                    current_url = resolve_safe_redirect_url(current_url, candidate.headers.get("location", ""))
                    continue
                resp = candidate
                break
            if resp is not None and resp.status_code == 200:
                data = resp.json()
                user = (data.get("data") or {}).get("user")
                if user:
                    pic = user.get("profile_pic_url_hd") or user.get("profile_pic_url")
                    full_name = user.get("full_name") or username
                    bio = user.get("biography") or ""
                    followers = (user.get("edge_followed_by") or {}).get("count")
                    platform = detect_platform(url)
                    return {
                        "url": url,
                        "platform": platform["id"],
                        "platform_name": platform["name"],
                        "platform_color": platform["color"],
                        "kind": "profile",
                        "title": f"{full_name} (@{username})",
                        "uploader": full_name,
                        "uploader_handle": f"@{username}",
                        "description": bio,
                        "hashtags": extract_hashtags(bio),
                        "thumbnail": pic,
                        "duration": None,
                        "view_count": None,
                        "like_count": followers,
                        "stat_label": "Followers" if followers is not None else None,
                        "upload_date": None,
                        "video_qualities": [],
                        "audio_options": [],
                        "subtitles": [],
                        "entries": [],
                        "has_ffmpeg": has_ffmpeg(),
                        "supports_gif": False,
                    }
    except Exception as exc:
        logger.debug("Instagram profile lookup failed for %s: %s", username, exc)
    raise ValueError(
        "Instagram restricted public profile lookup right now. Please paste a specific public Reel or Post link instead."
    )


def inspect_url(raw_url: str) -> dict[str, Any]:
    """Fetch metadata, formats, hashtags, captions, and carousel/playlist entries for a URL."""
    url = normalize_media_url(validate_public_url(raw_url))
    platform = detect_platform(url)

    ig_user = extract_instagram_username(url)
    if ig_user:
        return _inspect_instagram_profile(ig_user, url)

    opts = _base_ydl_opts()
    opts.update(
        {
            "skip_download": True,
            "playlistend": MAX_MULTI_ITEMS,
            "noplaylist": False,
        }
    )

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as exc:
        raise ValueError(friendly_yt_dlp_error(exc, platform["name"])) from exc

    if not info:
        raise ValueError(f"No media found at that {platform['name']} link.")

    is_collection = info.get("_type") in {"playlist", "multi_video"} and bool(info.get("entries"))
    if is_collection:
        raw_entries = [e for e in (info.get("entries") or []) if e]
        entries: list[dict[str, Any]] = []
        for idx, entry in enumerate(raw_entries[:MAX_MULTI_ITEMS], start=1):
            entry_url = entry.get("webpage_url") or entry.get("url") or url
            if entry_url and not entry_url.startswith("http"):
                entry_url = url
            entry_thumb = entry.get("thumbnail")
            if not entry_thumb and entry.get("thumbnails"):
                entry_thumb = entry["thumbnails"][-1].get("url")
            entries.append(
                {
                    "index": idx,
                    "id": str(entry.get("id") or idx),
                    "title": entry.get("title") or f"Item {idx}",
                    "url": entry_url,
                    "thumbnail": entry_thumb,
                    "duration": entry.get("duration"),
                    "uploader": entry.get("uploader") or entry.get("channel") or info.get("uploader"),
                    "ext": entry.get("ext") or "mp4",
                    "has_video": entry.get("vcodec") not in ("none",) if "vcodec" in entry else True,
                }
            )
        first = raw_entries[0] if raw_entries else {}
        thumb = info.get("thumbnail") or (first.get("thumbnail") if first else None)
        if not thumb and info.get("thumbnails"):
            thumb = info["thumbnails"][-1].get("url")
        if not thumb and first.get("thumbnails"):
            thumb = first["thumbnails"][-1].get("url")
        description = info.get("description") or first.get("description") or ""
        title = info.get("title") or first.get("title") or f"{platform['name']} Collection"
        total_count = info.get("playlist_count") or len(entries)
        return {
            "url": url,
            "platform": platform["id"],
            "platform_name": platform["name"],
            "platform_color": platform["color"],
            "kind": "collection",
            "title": title,
            "uploader": info.get("uploader") or info.get("channel") or first.get("uploader") or platform["name"],
            "uploader_handle": info.get("uploader_id") or first.get("uploader_id") or "",
            "description": description,
            "hashtags": extract_hashtags(f"{title}\n{description}"),
            "thumbnail": thumb,
            "duration": None,
            "view_count": info.get("view_count"),
            "like_count": info.get("like_count"),
            "stat_label": "Likes" if info.get("like_count") is not None else None,
            "upload_date": info.get("upload_date") or first.get("upload_date"),
            "video_qualities": [
                {"key": "best", "label": "Best Quality", "height": None, "ext": "mp4", "fps": None, "filesize": None, "note": "Per item"},
                {"key": "1080", "label": "1080p Full HD", "height": 1080, "ext": "mp4", "fps": None, "filesize": None, "note": "Up to 1080p"},
                {"key": "720", "label": "720p HD", "height": 720, "ext": "mp4", "fps": None, "filesize": None, "note": "Up to 720p"},
            ],
            "audio_options": _audio_options(),
            "subtitles": [],
            "entries": entries,
            "total_entries": total_count,
            "has_ffmpeg": has_ffmpeg(),
            "supports_gif": False,
        }

    # Single media item
    formats = info.get("formats") or []
    duration = info.get("duration")
    description = info.get("description") or ""
    title = info.get("title") or f"{platform['name']} Media"
    thumb = info.get("thumbnail")
    if not thumb and info.get("thumbnails"):
        thumb = info["thumbnails"][-1].get("url")

    uploader = info.get("uploader") or info.get("channel") or info.get("creator") or platform["name"]
    handle = info.get("uploader_id") or info.get("channel_id") or ""
    if handle and not handle.startswith("@") and platform["id"] in {"instagram", "x", "tiktok", "threads"}:
        handle = f"@{handle}"

    is_audio_only = bool(formats) and all(f.get("vcodec") in (None, "none") for f in formats)
    return {
        "url": info.get("webpage_url") or url,
        "platform": platform["id"],
        "platform_name": platform["name"],
        "platform_color": platform["color"],
        "kind": "audio" if is_audio_only else "video",
        "title": title,
        "uploader": uploader,
        "uploader_handle": handle,
        "description": description,
        "hashtags": extract_hashtags(f"{title}\n{description}"),
        "thumbnail": thumb,
        "duration": float(duration) if duration is not None else None,
        "view_count": info.get("view_count"),
        "like_count": info.get("like_count"),
        "comment_count": info.get("comment_count"),
        "stat_label": "Likes" if info.get("like_count") is not None else None,
        "upload_date": info.get("upload_date"),
        "video_qualities": [] if is_audio_only else _build_quality_options(formats, duration),
        "audio_options": _audio_options(),
        "subtitles": _extract_subtitles(info),
        "entries": [],
        "total_entries": 1,
        "has_ffmpeg": has_ffmpeg(),
        "supports_gif": bool(has_ffmpeg() and not is_audio_only),
    }


def _audio_options() -> list[dict[str, Any]]:
    return [
        {"key": "mp3_320", "label": "MP3 · 320 kbps", "codec": "mp3", "bitrate": "320", "note": "Studio quality"},
        {"key": "mp3_192", "label": "MP3 · 192 kbps", "codec": "mp3", "bitrate": "192", "note": "Balanced size"},
        {"key": "mp3_128", "label": "MP3 · 128 kbps", "codec": "mp3", "bitrate": "128", "note": "Compact"},
        {"key": "m4a", "label": "M4A · Original", "codec": "m4a", "bitrate": "192", "note": "Apple-friendly"},
        {"key": "wav", "label": "WAV · Lossless", "codec": "wav", "bitrate": "", "note": "Uncompressed"},
    ]


def _video_format_selector(quality: str) -> str:
    if quality and quality.isdigit():
        h = int(quality)
        if has_ffmpeg():
            return (
                f"bestvideo[height<={h}][ext=mp4]+bestaudio[ext=m4a]/"
                f"bestvideo[height<={h}]+bestaudio/"
                f"best[height<={h}][ext=mp4]/best[height<={h}]/best"
            )
        return f"best[height<={h}][ext=mp4]/best[height<={h}]/best"
    if has_ffmpeg():
        return "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best[ext=mp4]/best"
    return "best[ext=mp4]/best"


def _run_ffmpeg(args: list[str], check_cancel: Callable[[], None]) -> None:
    check_cancel()
    ff_bin = _ffmpeg_bin()
    if not ff_bin:
        raise RuntimeError("Media processing tool is not available on this server.")
    deadline = time.monotonic() + FFMPEG_TIMEOUT_SECONDS
    with tempfile.TemporaryFile(mode="w+b") as stderr_file:
        proc = subprocess.Popen(
            [ff_bin, "-y", "-hide_banner", "-loglevel", "error", *args],
            stdout=subprocess.DEVNULL,
            stderr=stderr_file,
        )
        while proc.poll() is None:
            try:
                check_cancel()
            except JobCancelledError:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                raise
            if time.monotonic() >= deadline:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                logger.warning("ffmpeg timed out after %ss", FFMPEG_TIMEOUT_SECONDS)
                raise RuntimeError("Media processing timed out. Try trimming to a shorter clip.")
            time.sleep(0.2)
        if proc.returncode != 0:
            stderr_file.seek(0, os.SEEK_END)
            size = stderr_file.tell()
            stderr_file.seek(max(0, size - 4096))
            err = stderr_file.read().decode("utf-8", errors="replace").strip()
            logger.warning("ffmpeg failed (rc=%s): %s", proc.returncode, err[:500])
            raise RuntimeError("Media processing failed. Please try a different format or shorter clip.")


def _find_downloaded_file(job_dir: Path, preferred_exts: tuple[str, ...] = ()) -> Path:
    root = job_dir.resolve()
    candidates = [
        p for p in job_dir.iterdir()
        if p.is_file()
        and not p.name.endswith((".part", ".ytdl", ".temp"))
        and p.resolve().is_relative_to(root)
    ]
    if not candidates:
        raise RuntimeError("No output file was produced.")
    if preferred_exts:
        matched = [p for p in candidates if p.suffix.lower() in preferred_exts]
        if matched:
            return max(matched, key=lambda p: p.stat().st_size)
    return max(candidates, key=lambda p: p.stat().st_size)


def _safe_fetch_image_sync(image_url: str, *, max_bytes: int = MAX_THUMB_BYTES, timeout: float = 20.0) -> bytes:
    current_url = validate_public_url(image_url)
    with httpx.Client(timeout=timeout, follow_redirects=False, headers=COMMON_HEADERS) as client:
        for _ in range(MAX_REDIRECTS + 1):
            with client.stream("GET", current_url) as resp:
                if resp.status_code in {301, 302, 303, 307, 308}:
                    location = resp.headers.get("location", "")
                    current_url = resolve_safe_redirect_url(current_url, location)
                    continue
                if resp.status_code != 200:
                    raise ValueError("Could not download cover image from source.")
                content_type = resp.headers.get("content-type", "").split(";")[0].strip().lower()
                if content_type not in ALLOWED_IMAGE_CONTENT_TYPES:
                    raise ValueError("Source did not return a supported raster image.")
                chunks: list[bytes] = []
                total = 0
                for chunk in resp.iter_bytes():
                    total += len(chunk)
                    if total > max_bytes:
                        raise ValueError("Cover image exceeds maximum allowed size.")
                    chunks.append(chunk)
                return b"".join(chunks)
    raise ValueError("Too many redirects while fetching cover image.")


def _download_image_as_jpg(image_url: str, output_path: Path) -> Path:
    raw_bytes = _safe_fetch_image_sync(image_url, max_bytes=MAX_THUMB_BYTES, timeout=20.0)
    try:
        with Image.open(io.BytesIO(raw_bytes)) as opened:
            img = opened.convert("RGB")
            img.save(output_path, format="JPEG", quality=94, optimize=True)
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError) as exc:
        logger.warning("Image conversion failed: %s", exc)
        raise ValueError("Could not decode the cover image.") from exc
    return output_path


def execute_download(
    *,
    job_dir: Path,
    url: str,
    mode: str,
    quality: str = "best",
    audio_format: str = "mp3_192",
    compress: str = "none",
    trim_start: float | None = None,
    trim_end: float | None = None,
    gif_fps: int = 12,
    gif_width: int = 480,
    subtitle_lang: str = "en",
    selected_indices: list[int] | None = None,
    on_progress: Callable[[dict[str, Any]], None],
    check_cancel: Callable[[], None],
) -> dict[str, Any]:
    """Execute a real media download/transform and return output file details."""
    job_dir.mkdir(parents=True, exist_ok=True)
    safe_url = normalize_media_url(validate_public_url(url))
    platform = detect_platform(safe_url)

    on_progress({"stage": "Connecting", "progress": 4, "message": f"Contacting {platform['name']}…"})
    check_cancel()

    # Special case: Instagram DP / Profile picture
    ig_user = extract_instagram_username(safe_url)
    if ig_user:
        info = _inspect_instagram_profile(ig_user, safe_url)
        if not info.get("thumbnail"):
            raise ValueError("Could not locate profile picture.")
        out = job_dir / f"{sanitize_filename(ig_user)}_dp.jpg"
        on_progress({"stage": "Saving image", "progress": 50, "message": "Downloading HD profile photo…"})
        _download_image_as_jpg(info["thumbnail"], out)
        return {
            "path": out,
            "filename": out.name,
            "title": info["title"],
            "mime": "image/jpeg",
            "size": out.stat().st_size,
            "platform": platform["id"],
            "thumbnail": info.get("thumbnail"),
        }

    # Special case: Thumbnail download
    if mode == "thumbnail":
        meta = inspect_url(safe_url)
        thumb_url = meta.get("thumbnail")
        if not thumb_url:
            raise ValueError("No cover thumbnail is available for this link.")
        on_progress({"stage": "Saving image", "progress": 55, "message": "Saving high-resolution cover…"})
        stem = sanitize_filename(meta.get("title") or "cover")
        out = job_dir / f"{stem}_cover.jpg"
        _download_image_as_jpg(thumb_url, out)
        return {
            "path": out,
            "filename": out.name,
            "title": meta.get("title") or stem,
            "mime": "image/jpeg",
            "size": out.stat().st_size,
            "platform": platform["id"],
            "thumbnail": thumb_url,
        }

    # Special case: Subtitle download (.srt)
    if mode == "subtitle":
        clean_sub_lang = (subtitle_lang or "en").strip()
        if not SUBTITLE_LANG_RE.fullmatch(clean_sub_lang):
            raise ValueError("Invalid subtitle language code.")
        on_progress({"stage": "Fetching captions", "progress": 30, "message": f"Fetching {clean_sub_lang} subtitles…"})
        opts = _base_ydl_opts()
        opts.update(
            {
                "skip_download": True,
                "writesubtitles": True,
                "writeautomaticsub": True,
                "subtitleslangs": [clean_sub_lang],
                "subtitlesformat": "srt/best",
                "outtmpl": str(job_dir / "%(title).70s.%(ext)s"),
                "postprocessors": [{"key": "FFmpegSubtitlesConvertor", "format": "srt"}] if has_ffmpeg() else [],
            }
        )
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(safe_url, download=True)
        except Exception as exc:
            raise ValueError(friendly_yt_dlp_error(exc, platform["name"])) from exc
        out = _find_downloaded_file(job_dir, (".srt", ".vtt"))
        stem = sanitize_filename((info or {}).get("title") or out.stem)
        final_out = (job_dir / f"{stem}_{clean_sub_lang}{out.suffix}").resolve()
        if not final_out.is_relative_to(job_dir.resolve()):
            raise ValueError("Invalid subtitle output path.")
        try:
            if out.resolve() != final_out:
                out.rename(final_out)
            size = final_out.stat().st_size
        except OSError as exc:
            logger.warning("Failed to save subtitle file: %s", exc)
            raise RuntimeError("Could not save subtitle file.") from exc
        return {
            "path": final_out,
            "filename": final_out.name,
            "title": (info or {}).get("title") or stem,
            "mime": "application/x-subrip" if final_out.suffix == ".srt" else "text/vtt",
            "size": size,
            "platform": platform["id"],
            "thumbnail": (info or {}).get("thumbnail"),
        }

    # Special case: Multi-item carousel/playlist ZIP
    if mode == "multi":
        indices = [i for i in (selected_indices or []) if isinstance(i, int) and 1 <= i <= MAX_MULTI_ITEMS]
        indices = sorted(set(indices))[:MAX_MULTI_ITEMS]
        items_dir = job_dir / "items"
        items_dir.mkdir(parents=True, exist_ok=True)
        opts = _base_ydl_opts()

        def hook(d: dict[str, Any]) -> None:
            check_cancel()
            if d.get("status") == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                dl = d.get("downloaded_bytes") or 0
                if dl > MAX_DOWNLOAD_BYTES:
                    raise ValueError("An item exceeds the server's maximum allowed download size.")
                pct = min(82, 8 + int((dl / total) * 74)) if total else 35
                on_progress(
                    {
                        "stage": "Downloading items",
                        "progress": pct,
                        "speed": d.get("speed"),
                        "eta": d.get("eta"),
                        "message": "Saving item…",
                    }
                )

        opts.update(
            {
                "format": _video_format_selector(quality),
                "merge_output_format": "mp4" if has_ffmpeg() else None,
                "outtmpl": str(items_dir / "%(playlist_index)02d_%(title).55s.%(ext)s"),
                "playlistend": MAX_MULTI_ITEMS,
                "progress_hooks": [hook],
                "ignoreerrors": True,
            }
        )
        if indices:
            opts["playlist_items"] = ",".join(str(i) for i in indices)

        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(safe_url, download=True)
        except (JobCancelledError, ValueError):
            raise
        except Exception as exc:
            raise ValueError(friendly_yt_dlp_error(exc, platform["name"])) from exc

        items_root = items_dir.resolve()
        files = sorted(
            p for p in items_dir.iterdir()
            if p.is_file()
            and not p.name.endswith((".part", ".ytdl", ".temp"))
            and p.resolve().is_relative_to(items_root)
        )
        if not files:
            raise ValueError("Could not download any items from this collection.")
        skipped_count = max(0, len(indices) - len(files)) if indices else 0
        if len(files) == 1:
            single = files[0]
            try:
                size = single.stat().st_size
            except OSError as exc:
                logger.warning("Failed to stat multi-item file: %s", exc)
                raise RuntimeError("Could not read downloaded item.") from exc
            return {
                "path": single,
                "filename": sanitize_filename(single.stem) + single.suffix,
                "title": (info or {}).get("title") or single.stem,
                "mime": "video/mp4" if single.suffix.lower() == ".mp4" else "application/octet-stream",
                "size": size,
                "platform": platform["id"],
                "thumbnail": (info or {}).get("thumbnail"),
                "skipped_count": skipped_count,
            }

        total_bytes = sum(f.stat().st_size for f in files)
        if total_bytes > MAX_BATCH_ZIP_BYTES:
            raise ValueError("Combined collection size exceeds the maximum ZIP limit.")

        on_progress({"stage": "Packing ZIP", "progress": 90, "message": f"Bundling {len(files)} items into ZIP…"})
        stem = sanitize_filename((info or {}).get("title") or f"{platform['id']}_collection")
        zip_path = job_dir / f"{stem}_{len(files)}_items.zip"
        try:
            with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
                used_names: set[str] = set()
                for f in files:
                    arc = sanitize_filename(f.stem) + f.suffix
                    counter = 2
                    while arc in used_names:
                        arc = f"{sanitize_filename(f.stem)}_{counter}{f.suffix}"
                        counter += 1
                    used_names.add(arc)
                    zf.write(f, arcname=arc)
            zip_size = zip_path.stat().st_size
        except OSError as exc:
            logger.warning("Failed to build multi-item ZIP: %s", exc)
            raise RuntimeError("Could not bundle downloaded items into a ZIP file.") from exc
        return {
            "path": zip_path,
            "filename": zip_path.name,
            "title": (info or {}).get("title") or stem,
            "mime": "application/zip",
            "size": zip_size,
            "platform": platform["id"],
            "thumbnail": (info or {}).get("thumbnail"),
            "skipped_count": skipped_count,
        }

    # Standard single-item download: video, audio, or gif
    last_emit = {"t": 0.0}

    def progress_hook(d: dict[str, Any]) -> None:
        check_cancel()
        status = d.get("status")
        now = time.monotonic()
        if status == "downloading" and now - last_emit["t"] >= 0.2:
            last_emit["t"] = now
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            if downloaded > MAX_DOWNLOAD_BYTES:
                raise ValueError("This file exceeds the server's maximum allowed download size.")
            if total:
                pct = int(min(78, 12 + (downloaded / total) * 66))
            else:
                pct = int(min(74, 16 + (downloaded / (1024 * 1024)) * 8))
            on_progress(
                {
                    "stage": "Downloading",
                    "progress": pct,
                    "downloaded": downloaded,
                    "total": total or None,
                    "speed": d.get("speed"),
                    "eta": d.get("eta"),
                    "message": "Fetching media stream…",
                }
            )
        elif status == "finished":
            on_progress(
                {
                    "stage": "Processing",
                    "progress": 82,
                    "speed": None,
                    "eta": None,
                    "message": "Preparing final file…",
                }
            )

    opts = _base_ydl_opts()
    opts.update(
        {
            "noplaylist": True,
            "outtmpl": str(job_dir / "source.%(ext)s"),
            "progress_hooks": [progress_hook],
        }
    )

    if mode == "audio":
        if not has_ffmpeg():
            opts["format"] = "bestaudio[ext=m4a]/bestaudio/best"
        else:
            opts["format"] = "bestaudio/best"
    else:
        opts["format"] = _video_format_selector(quality)
        if has_ffmpeg():
            opts["merge_output_format"] = "mp4"

    on_progress({"stage": "Resolving stream", "progress": 10, "message": f"Fetching {platform['name']} media stream…"})
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(safe_url, download=True)
    except (JobCancelledError, ValueError):
        raise
    except Exception as exc:
        raise ValueError(friendly_yt_dlp_error(exc, platform["name"])) from exc

    check_cancel()
    raw_file = _find_downloaded_file(job_dir)
    title = (info or {}).get("title") or f"{platform['name']} clip"
    stem = sanitize_filename(title)
    thumb = (info or {}).get("thumbnail")

    safe_trim_start = (
        float(trim_start)
        if trim_start is not None and math.isfinite(float(trim_start)) and float(trim_start) >= 0
        else None
    )
    safe_trim_end = (
        float(trim_end)
        if trim_end is not None and math.isfinite(float(trim_end)) and float(trim_end) > 0
        else None
    )
    has_trim = (safe_trim_start is not None and safe_trim_start > 0) or (safe_trim_end is not None)
    trim_args: list[str] = []
    if has_trim:
        start_val = max(0.0, safe_trim_start or 0.0)
        trim_args += ["-ss", f"{start_val:.2f}"]
        if safe_trim_end is not None:
            if safe_trim_end <= start_val:
                raise ValueError("Trim end time must be greater than start time.")
            trim_args += ["-to", f"{safe_trim_end:.2f}"]

    if mode == "audio":
        if not has_ffmpeg():
            final_path = job_dir / f"{stem}{raw_file.suffix}"
            try:
                if raw_file != final_path:
                    raw_file.rename(final_path)
            except OSError as exc:
                logger.warning("Failed to finalize audio file: %s", exc)
                raise RuntimeError("Could not save the downloaded audio file.") from exc
            mime = "audio/mp4" if final_path.suffix == ".m4a" else "audio/mpeg"
        else:
            codec_map = {
                "mp3_320": ("mp3", ["-c:a", "libmp3lame", "-b:a", "320k"], "audio/mpeg"),
                "mp3_192": ("mp3", ["-c:a", "libmp3lame", "-b:a", "192k"], "audio/mpeg"),
                "mp3_128": ("mp3", ["-c:a", "libmp3lame", "-b:a", "128k"], "audio/mpeg"),
                "m4a": ("m4a", ["-c:a", "aac", "-b:a", "192k"], "audio/mp4"),
                "wav": ("wav", ["-c:a", "pcm_s16le"], "audio/wav"),
            }
            ext, codec_args, mime = codec_map.get(audio_format, codec_map["mp3_192"])
            final_path = job_dir / f"{stem}.{ext}"
            on_progress({"stage": "Converting audio", "progress": 88, "message": f"Exporting {ext.upper()}…"})
            ff_args = ["-i", str(raw_file), *trim_args, "-vn", *codec_args, str(final_path)]
            _run_ffmpeg(ff_args, check_cancel)
            raw_file.unlink(missing_ok=True)
        try:
            size = final_path.stat().st_size
        except OSError as exc:
            logger.warning("Failed to stat audio output: %s", exc)
            raise RuntimeError("Could not read the processed audio file.") from exc
        return {
            "path": final_path,
            "filename": final_path.name,
            "title": title,
            "mime": mime,
            "size": size,
            "platform": platform["id"],
            "thumbnail": thumb,
        }

    if mode == "gif":
        if not has_ffmpeg():
            raise ValueError("GIF export requires ffmpeg on the server.")
        fps = max(6, min(20, int(gif_fps or 12)))
        width = max(240, min(720, int(gif_width or 480)))
        start_val = max(0.0, safe_trim_start or 0.0)
        duration_cap = MAX_GIF_DURATION_SECONDS
        if safe_trim_end is not None and safe_trim_end > start_val:
            duration_cap = min(MAX_GIF_DURATION_SECONDS, safe_trim_end - start_val)
        on_progress({"stage": "Creating GIF", "progress": 89, "message": f"Rendering {width}px GIF at {fps} fps…"})
        final_path = job_dir / f"{stem}.gif"
        vf = f"fps={fps},scale={width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse=dither=bayer"
        _run_ffmpeg(
            ["-ss", f"{start_val:.2f}", "-t", f"{duration_cap:.2f}", "-i", str(raw_file), "-vf", vf, "-loop", "0", str(final_path)],
            check_cancel,
        )
        raw_file.unlink(missing_ok=True)
        try:
            size = final_path.stat().st_size
        except OSError as exc:
            logger.warning("Failed to stat GIF output: %s", exc)
            raise RuntimeError("Could not read the generated GIF file.") from exc
        return {
            "path": final_path,
            "filename": final_path.name,
            "title": title,
            "mime": "image/gif",
            "size": size,
            "platform": platform["id"],
            "thumbnail": thumb,
        }

    # Video output (optional trim and/or compress)
    needs_ffmpeg_pass = has_ffmpeg() and (has_trim or compress in {"balanced", "small"})
    if needs_ffmpeg_pass:
        label = "Trimming & optimizing…" if has_trim and compress != "none" else ("Trimming clip…" if has_trim else "Compressing video…")
        on_progress({"stage": "Optimizing", "progress": 89, "message": label})
        final_path = job_dir / f"{stem}.mp4"
        ff_args: list[str] = ["-i", str(raw_file)]
        if has_trim:
            ff_args.extend(trim_args)
        if compress == "small":
            ff_args.extend([
                "-vf", "scale='min(720,iw)':-2",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "30",
                "-c:a", "aac", "-b:a", "96k",
                "-movflags", "+faststart",
            ])
        elif compress == "balanced":
            ff_args.extend([
                "-vf", "scale='min(1080,iw)':-2",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "25",
                "-c:a", "aac", "-b:a", "128k",
                "-movflags", "+faststart",
            ])
        else:
            # Frame-accurate trim without shrinking quality
            ff_args.extend([
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "21",
                "-c:a", "aac", "-b:a", "160k",
                "-movflags", "+faststart",
            ])
        ff_args.append(str(final_path))
        _run_ffmpeg(ff_args, check_cancel)
        raw_file.unlink(missing_ok=True)
    else:
        ext = raw_file.suffix.lower() or ".mp4"
        final_path = job_dir / f"{stem}{ext}"
        try:
            if raw_file != final_path:
                raw_file.rename(final_path)
        except OSError as exc:
            logger.warning("Failed to finalize video file: %s", exc)
            raise RuntimeError("Could not save the downloaded video file.") from exc

    try:
        size = final_path.stat().st_size
    except OSError as exc:
        logger.warning("Failed to stat video output: %s", exc)
        raise RuntimeError("Could not read the processed video file.") from exc
    return {
        "path": final_path,
        "filename": final_path.name,
        "title": title,
        "mime": "video/mp4" if final_path.suffix.lower() == ".mp4" else "application/octet-stream",
        "size": size,
        "platform": platform["id"],
        "thumbnail": thumb,
    }

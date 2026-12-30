"""Central configuration for ClipVault branding, credits, and limits."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"
DOWNLOAD_DIR = Path(os.environ.get("CLIPVAULT_DOWNLOAD_DIR", "/tmp/clipvault_jobs"))
DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
try:
    os.chmod(DOWNLOAD_DIR, 0o700)
except OSError:
    pass

# Optional cookies.txt path for user-supplied local authentication (e.g. IG rate limits).
COOKIES_FILE = os.environ.get("CLIPVAULT_COOKIES_FILE", "").strip() or None

APP_NAME = "ClipVault"
APP_TAGLINE = "Clean, fast media saving across every social platform."
APP_VERSION = "1.0.0"
APP_YEAR = 2026

# Single source of truth for Credits & About section.
# Fill in any optional social/donate URLs below and they automatically appear in the UI.
CREDITS: dict[str, Any] = {
    "developer": "Naeem Akhtar",
    "role": "Creator & Developer",
    "origin_badge": "Made with love in India",
    "email": "toolocean.site@gmail.com",
    "website": "",  # e.g. "https://toolocean.site"
    "copyright": f"© {APP_YEAR} {APP_NAME} · Naeem Akhtar. All rights reserved.",
    "socials": [
        {
            "id": "instagram",
            "label": "Instagram",
            "handle": "@shy.is.character",
            "url": "https://instagram.com/shy.is.character",
        },
        # Optional links — leave url empty to keep hidden until provided.
        {
            "id": "youtube",
            "label": "YouTube",
            "handle": "",
            "url": "",
        },
        {
            "id": "x",
            "label": "X (Twitter)",
            "handle": "",
            "url": "",
        },
        {
            "id": "telegram",
            "label": "Telegram",
            "handle": "",
            "url": "",
        },
        {
            "id": "github",
            "label": "GitHub",
            "handle": "",
            "url": "",
        },
    ],
    "donate": {
        "label": "Support ClipVault",
        "upi_id": "mdakhtar0@kotakbank",
        "payee_name": "Naeem Akhtar",
        "currency": "INR",
        "presets": [20, 50, 100, 250, 500],
        "default_note": "Support ClipVault",
        "url": "",  # Optional external BuyMeACoffee/Ko-fi URL
    },
}

# Operational & security limits
MAX_BATCH_URLS = 20
MAX_MULTI_ITEMS = 20
JOB_TTL_SECONDS = 30 * 60  # Auto-cleanup downloaded files after 30 minutes
MAX_THUMB_BYTES = 10 * 1024 * 1024  # 10 MB thumbnail proxy cap
MAX_DOWNLOAD_BYTES = int(os.environ.get("CLIPVAULT_MAX_DOWNLOAD_BYTES", str(500 * 1024 * 1024)))
MAX_MEDIA_DURATION_SECONDS = int(os.environ.get("CLIPVAULT_MAX_DURATION_SECONDS", str(60 * 60)))
MAX_BATCH_ZIP_BYTES = int(os.environ.get("CLIPVAULT_MAX_BATCH_ZIP_BYTES", str(500 * 1024 * 1024)))
MAX_GIF_DURATION_SECONDS = 30
REQUEST_TIMEOUT_SECONDS = 30
FFMPEG_TIMEOUT_SECONDS = int(os.environ.get("CLIPVAULT_FFMPEG_TIMEOUT_SECONDS", "180"))
DNS_TIMEOUT_SECONDS = 4.0
MAX_REDIRECTS = 5
MAX_CONCURRENT_JOBS = 4
MAX_ACTIVE_JOBS = int(os.environ.get("CLIPVAULT_MAX_ACTIVE_JOBS", "200"))
MAX_JOBS_PER_IP = int(os.environ.get("CLIPVAULT_MAX_JOBS_PER_IP", "25"))
MAX_CONCURRENT_THUMB_FETCHES = int(os.environ.get("CLIPVAULT_MAX_CONCURRENT_THUMBS", "8"))
MAX_CONCURRENT_CHUNK_READS = int(os.environ.get("CLIPVAULT_MAX_CONCURRENT_CHUNKS", "12"))
CLEANUP_INTERVAL_SECONDS = 60
ALLOWED_IMAGE_CONTENT_TYPES = frozenset(
    {"image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"}
)
ENABLE_API_DOCS = os.environ.get("CLIPVAULT_ENABLE_DOCS", "").strip().lower() in {"1", "true", "yes"}
ENABLE_REMOTE_YTDLP_JS = os.environ.get("CLIPVAULT_ENABLE_REMOTE_JS", "").strip().lower() in {"1", "true", "yes"}

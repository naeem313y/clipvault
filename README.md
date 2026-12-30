# ClipVault

**ClipVault** is a clean, Apple-style minimalist multi-platform media downloader web app & installable **PWA**, powered by a real **FastAPI + yt-dlp + ffmpeg** backend.

- **Live App (Full Backend + UI on Cloud Run)**: [clipvault-605887427142.asia-east1.run.app](https://clipvault-605887427142.asia-east1.run.app)
- **Live UI (GitHub Pages, auto-connected to Cloud Run)**: [naeem313y.github.io/clipvault](https://naeem313y.github.io/clipvault/)
- **Made by**: **Naeem Akhtar** · Instagram: [@shy.is.character](https://instagram.com/shy.is.character) · Contact: [toolocean.site@gmail.com](mailto:toolocean.site@gmail.com)

## Features

- **Multi-platform support**: Instagram (Reels, Posts, Carousels, Audio, public Stories/DP*), YouTube (Videos, Shorts, 4K/HD, Playlists, Audio, Subtitles, Thumbnails), Facebook, X (Twitter), Snapchat, TikTok, Pinterest, Reddit, Threads, Twitch, LinkedIn, plus 1,000+ sites supported by `yt-dlp`.
- **Precision media studio**: Quality picker (4K → 240p, proper Vertical labels for Shorts/Reels), compression presets (`Original`, `Balanced`, `Compact 720p`), MP3 (320/192/128) / M4A / WAV audio extraction, interactive **Trim**, **Animated GIF export**, **Cover JPG**, and **.SRT subtitles**.
- **Reliable live progress & chunked saves**: Resilient JSON polling (no SSE requirement) and automatic chunked downloads (`/api/jobs/{id}/chunk`, `/api/batch/{id}/chunk`) so large videos & ZIPs save cleanly even behind 4 MB proxy caps.
- **Carousel / Playlist selector**: Select individual slides/items and download them bundled as a **ZIP**.
- **Batch Queue**: Paste up to 20 links (even inside messy text) and download individually or as a single **ZIP**.
- **Caption & Hashtag tools**: Expand captions, copy full captions, or click any `#hashtag` chip to copy.
- **Private Local Library**: History & Favorites stored strictly in your browser (`localStorage`), with Search, Platform Filters, Grid/List toggle, and JSON Backup/Restore.
- **Credits, Legal & UPI Donate**: Dedicated About & Credits view, Contact & Instagram links, Disclaimer, Privacy Policy, Terms of Use, Open-Source credits, and built-in **Support via UPI** sheet (`mdakhtar0@kotakbank`) with preset/custom INR amounts, optional note, scannable QR codes (works online AND offline on GitHub Pages!), and direct `upi://pay?...` app launcher (`/#donate`).
- **Clean Apple-style UI**: Light / Dark / System theme, frosted glass navigation, mobile bottom tab bar, keyboard shortcut (`⌘K` / `Ctrl+K`), installable PWA.

## Quick Start (Full Local App)

```bash
git clone https://github.com/naeem313y/clipvault.git
cd clipvault
pip install -r requirements.txt
./start.sh
```

Then open `http://localhost:8080`.

> **System dependencies**:
> - `ffmpeg` (`sudo apt install ffmpeg` / `brew install ffmpeg`) — required for video+audio merging, MP3/M4A/WAV conversion, trimming, compression, and GIF export.
> - `node` (Node.js) — automatically used by `yt-dlp` when available to help resolve YouTube JS challenges.

## One-Click Full-Stack Hosting (Render / Docker)

GitHub Pages only hosts static files (`frontend/`). To run the real downloader backend (`FastAPI` + `yt-dlp` + `ffmpeg`) live online:

1. Push/connect this repository on **[Render.com](https://render.com)** (uses the included [`render.yaml`](render.yaml) & [`Dockerfile`](Dockerfile)).
2. Deploy as a **Docker Web Service**.
3. Open the Render URL directly (full app), **or** paste that Render URL into **About → Server Connection** on [naeem313y.github.io/clipvault](https://naeem313y.github.io/clipvault/).

```bash
# Or self-host anywhere with Docker
docker build -t clipvault .
docker run -p 8080:8080 -e CLIPVAULT_CORS_ORIGINS="https://naeem313y.github.io" clipvault
```

## Optional: Local Cookies for YouTube / Stories / Rate Limits

Some platforms (especially YouTube on datacenter IPs, Instagram Stories, or login-gated content) require authentication or a residential IP. On a **local self-hosted machine**, export your own browser `cookies.txt` and pass:

```bash
export CLIPVAULT_COOKIES_FILE=/path/to/cookies.txt
./start.sh
```

## Notice

Use ClipVault only for public content you own or have permission to save for personal use. Respect creators' copyright and platform terms.

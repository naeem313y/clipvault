"""Platform detection, URL extraction, and SSRF-safe validation utilities."""

from __future__ import annotations

import ipaddress
import re
import socket
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from typing import Any
from urllib.parse import urljoin, urlparse, urlunparse

from .config import DNS_TIMEOUT_SECONDS

URL_RE = re.compile(r"https?://[^\s<>\"'\]\)]+", re.IGNORECASE)
TRAILING_PUNCT_RE = re.compile(r"[.,;:!?)]+$")
SUBTITLE_LANG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$")
SAFE_ID_RE = re.compile(r"^[0-9a-f]{10,64}$")
UPI_ID_RE = re.compile(r"^[\w.\-]{2,64}@[\w.\-]{2,32}$")
FORBIDDEN_HOSTNAMES = frozenset(
    {
        "localhost",
        "localhost.localdomain",
        "ip6-localhost",
        "ip6-loopback",
        "metadata",
        "metadata.google.internal",
        "metadata.goog",
    }
)
_DNS_EXECUTOR = ThreadPoolExecutor(max_workers=8, thread_name_prefix="clipvault-dns")
IG_RESERVED_PATHS = {
    "p",
    "reel",
    "reels",
    "stories",
    "tv",
    "explore",
    "share",
    "accounts",
    "direct",
    "about",
    "developer",
    "legal",
}

PLATFORMS: list[dict[str, Any]] = [
    {
        "id": "instagram",
        "name": "Instagram",
        "domains": ["instagram.com", "instagr.am", "ddinstagram.com"],
        "color": "#E1306C",
        "types": ["Reels", "Posts", "Carousels", "Audio", "Stories*", "Profile Pic*"],
        "example": "https://www.instagram.com/reel/...",
        "note": "Public reels & posts work directly. Stories or private content may require login cookies when self-hosting.",
    },
    {
        "id": "youtube",
        "name": "YouTube",
        "domains": ["youtube.com", "youtu.be", "youtube-nocookie.com", "music.youtube.com"],
        "color": "#FF0000",
        "types": ["Videos", "Shorts", "4K / HD", "MP3 Audio", "Playlists", "Thumbnails", "Subtitles"],
        "example": "https://www.youtube.com/shorts/...",
        "note": "Supports single videos, Shorts, playlists (up to 20 selected), audio extraction, and .srt captions.",
    },
    {
        "id": "facebook",
        "name": "Facebook",
        "domains": ["facebook.com", "fb.watch", "fb.com", "m.facebook.com", "web.facebook.com"],
        "color": "#1877F2",
        "types": ["Reels", "Watch Videos", "Public Clips", "Audio"],
        "example": "https://fb.watch/...",
        "note": "Supports public Watch videos and Reels in HD/SD with optional MP3 audio extraction.",
    },
    {
        "id": "x",
        "name": "X (Twitter)",
        "domains": ["x.com", "twitter.com", "mobile.twitter.com", "fxtwitter.com", "vxtwitter.com", "t.co"],
        "color": "#111111",
        "types": ["Videos", "GIFs", "Clips", "Audio"],
        "example": "https://x.com/user/status/...",
        "note": "Works with both x.com and twitter.com links. Animated clips export cleanly as MP4 or GIF.",
    },
    {
        "id": "snapchat",
        "name": "Snapchat",
        "domains": ["snapchat.com", "story.snapchat.com", "t.snapchat.com"],
        "color": "#FFCC00",
        "types": ["Spotlight", "Public Stories", "Clips"],
        "example": "https://www.snapchat.com/spotlight/...",
        "note": "Works for public Spotlight links and shareable public stories where available.",
    },
    {
        "id": "tiktok",
        "name": "TikTok",
        "domains": ["tiktok.com", "vm.tiktok.com", "vt.tiktok.com"],
        "color": "#111111",
        "types": ["Videos", "Audio", "Slideshows"],
        "example": "https://www.tiktok.com/@user/video/...",
        "note": "Saves public TikTok clips and extracts clean soundtrack audio.",
    },
    {
        "id": "pinterest",
        "name": "Pinterest",
        "domains": ["pinterest.com", "pin.it", "in.pinterest.com"],
        "color": "#E60023",
        "types": ["Video Pins", "Idea Pins", "GIFs", "Thumbnails"],
        "example": "https://pin.it/...",
        "note": "Short pin.it links and full pinterest.com pin URLs are both supported.",
    },
    {
        "id": "reddit",
        "name": "Reddit",
        "domains": ["reddit.com", "redd.it", "v.redd.it", "old.reddit.com"],
        "color": "#FF4500",
        "types": ["Videos + Audio", "GIFs", "Clips"],
        "example": "https://www.reddit.com/r/.../comments/...",
        "note": "Automatically merges Reddit's separate video and audio streams into a single MP4.",
    },
    {
        "id": "threads",
        "name": "Threads",
        "domains": ["threads.net", "threads.com"],
        "color": "#111111",
        "types": ["Video Posts", "Reels", "Audio"],
        "example": "https://www.threads.net/@user/post/...",
        "note": "Public Threads videos and clips with smart caption extraction.",
    },
    {
        "id": "twitch",
        "name": "Twitch",
        "domains": ["twitch.tv", "clips.twitch.tv"],
        "color": "#9146FF",
        "types": ["Clips", "Public VODs", "Audio"],
        "example": "https://clips.twitch.tv/...",
        "note": "Best suited for Twitch clips and public highlights (use Trim for long VODs).",
    },
    {
        "id": "linkedin",
        "name": "LinkedIn",
        "domains": ["linkedin.com", "lnkd.in"],
        "color": "#0A66C2",
        "types": ["Public Videos", "Audio"],
        "example": "https://www.linkedin.com/posts/...",
        "note": "Works with publicly viewable video posts.",
    },
    {
        "id": "web",
        "name": "1,000+ More Sites",
        "domains": [],
        "color": "#0071E3",
        "types": ["Vimeo", "Dailymotion", "SoundCloud", "Bilibili", "Tumblr", "Streamable"],
        "example": "https://vimeo.com/...",
        "note": "Powered by yt-dlp extractors — paste almost any public media link to inspect formats.",
    },
]

PLATFORM_BY_ID = {p["id"]: p for p in PLATFORMS}


def _clean_hostname(host: str | None) -> str:
    if not host:
        return ""
    host = host.lower().strip(".")
    if host.startswith("www."):
        host = host[4:]
    return host


def detect_platform(url: str) -> dict[str, Any]:
    """Identify the source platform from a URL."""
    try:
        parsed = urlparse(url)
        host = _clean_hostname(parsed.hostname)
    except ValueError:
        return PLATFORM_BY_ID["web"]

    for platform in PLATFORMS:
        for domain in platform["domains"]:
            if host == domain or host.endswith("." + domain):
                return platform
    return PLATFORM_BY_ID["web"]


def extract_instagram_username(url: str) -> str | None:
    """Return username if URL looks like an Instagram profile page (not a post/reel)."""
    try:
        parsed = urlparse(url)
    except ValueError:
        return None
    host = _clean_hostname(parsed.hostname)
    if host not in {"instagram.com", "instagr.am"}:
        return None
    parts = [p for p in parsed.path.split("/") if p]
    if len(parts) == 1 and parts[0].lower() not in IG_RESERVED_PATHS:
        candidate = parts[0].lstrip("@")
        if re.fullmatch(r"[A-Za-z0-9._]{1,30}", candidate):
            return candidate
    return None


def extract_urls(text: str, limit: int = 20) -> list[str]:
    """Extract clean, deduplicated HTTP(S) URLs from arbitrary pasted share text."""
    seen: set[str] = set()
    results: list[str] = []
    for match in URL_RE.findall(text or ""):
        cleaned = TRAILING_PUNCT_RE.sub("", match.strip())
        if not cleaned or cleaned in seen:
            continue
        try:
            parsed = urlparse(cleaned)
            host = parsed.hostname
        except ValueError:
            continue
        if parsed.scheme.lower() in {"http", "https"} and host:
            normalized = urlunparse(
                (parsed.scheme.lower(), parsed.netloc, parsed.path, parsed.params, parsed.query, "")
            )
            if normalized not in seen:
                seen.add(normalized)
                results.append(normalized)
                if len(results) >= limit:
                    break
    return results


def _is_forbidden_ip(ip_str: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return True
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return (
        not addr.is_global
        or addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    )


def _resolve_host_with_timeout(host: str, port: int, timeout: float = DNS_TIMEOUT_SECONDS) -> list[Any]:
    future = _DNS_EXECUTOR.submit(socket.getaddrinfo, host, port)
    try:
        return future.result(timeout=timeout)
    except FuturesTimeoutError:
        raise ValueError("DNS lookup timed out for that host.") from None
    except socket.gaierror:
        raise ValueError(f"Could not resolve host: {host}") from None
    except OSError:
        raise ValueError(f"Could not resolve host: {host}") from None


def validate_public_url(raw_url: str) -> str:
    """Validate URL format and guard against SSRF to private/local/CGNAT/metadata addresses."""
    if not raw_url or not isinstance(raw_url, str):
        raise ValueError("Please enter a valid link.")

    # Allow messy share text containing a single link
    extracted = extract_urls(raw_url, limit=1)
    url = extracted[0] if extracted else raw_url.strip()

    try:
        parsed = urlparse(url)
        scheme = parsed.scheme.lower()
        host = parsed.hostname
        port = parsed.port
    except ValueError:
        raise ValueError("Link contains an invalid URL or port number.") from None

    if scheme not in {"http", "https"}:
        raise ValueError("Only http:// and https:// links are supported.")
    if parsed.username or parsed.password:
        raise ValueError("Links with embedded credentials are not allowed.")
    if not host:
        raise ValueError("Link is missing a valid domain name.")

    lower_host = host.lower().strip(".")
    if (
        lower_host in FORBIDDEN_HOSTNAMES
        or lower_host.endswith(".local")
        or lower_host.endswith(".internal")
        or lower_host.endswith(".localhost")
    ):
        raise ValueError("Local or internal network links are not allowed.")

    # Direct IP literal check
    is_ip_literal = False
    try:
        ipaddress.ip_address(lower_host)
        is_ip_literal = True
    except ValueError:
        is_ip_literal = False

    if is_ip_literal:
        if _is_forbidden_ip(lower_host):
            raise ValueError("Private or internal IP addresses are not allowed.")
    else:
        resolved_port = port if port is not None else (443 if scheme == "https" else 80)
        infos = _resolve_host_with_timeout(lower_host, resolved_port)
        if not infos:
            raise ValueError(f"Could not resolve host: {lower_host}")
        for info in infos:
            resolved_ip = info[4][0]
            if _is_forbidden_ip(resolved_ip):
                raise ValueError("Links resolving to private or internal addresses are not allowed.")

    return urlunparse((scheme, parsed.netloc, parsed.path, parsed.params, parsed.query, ""))


def resolve_safe_redirect_url(current_url: str, location: str) -> str:
    """Resolve an HTTP Location header relative to current_url and re-validate SSRF rules."""
    if not location or not isinstance(location, str):
        raise ValueError("Invalid redirect target.")
    target = urljoin(current_url, location.strip())
    return validate_public_url(target)


def normalize_media_url(url: str) -> str:
    """Normalize known share aliases for cleaner extraction."""
    parsed = urlparse(url)
    host = _clean_hostname(parsed.hostname)
    if host == "fxtwitter.com" or host == "vxtwitter.com":
        return urlunparse((parsed.scheme, "x.com", parsed.path, parsed.params, parsed.query, ""))
    if host == "ddinstagram.com":
        return urlunparse((parsed.scheme, "www.instagram.com", parsed.path, parsed.params, parsed.query, ""))
    return url

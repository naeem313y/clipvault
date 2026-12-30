import {
  cancelJob,
  downloadInChunks,
  fetchDonateQr,
  fetchMeta,
  getApiBase,
  getBatchStatus,
  inspectMedia,
  isStaticHost,
  isStaticHostNoBackend,
  proxyThumbUrl,
  setApiBase,
  startBatchJobs,
  startDownloadJob,
  subscribeJobEvents,
  testBackendConnection,
} from "./api.js";
import { icons, platformIcon } from "./icons.js";
import {
  addHistoryItem,
  clearAllLocalData,
  clearHistory,
  exportLibraryJson,
  getFavorites,
  getHistory,
  getSettings,
  getTheme,
  importLibraryJson,
  isFavorite,
  removeFavorite,
  removeHistoryItem,
  setTheme,
  toggleFavorite,
  updateSettings,
} from "./storage.js";
import {
  applyTheme,
  copyText,
  detectPlatformClient,
  esc,
  extractUrlsClient,
  formatBytes,
  formatCompactNumber,
  formatDuration,
  formatRelativeDate,
  formatSpeed,
  formatUploadDate,
  safeHref,
  showToast,
  triggerFileDownload,
} from "./ui.js";

const SAFE_UPI_RE = /^[\w.\-]{2,64}@[\w.\-]{2,32}$/;
const SAFE_EMAIL_RE = /^[^\s@<>:,"'\\]+@[^\s@<>:,"'\\]+\.[^\s@<>:,"'\\]+$/;

const DEFAULT_META = {
  name: "ClipVault",
  tagline: "Clean, fast media saving across every social platform.",
  version: "1.0.0",
  credits: {
    developer: "Naeem Akhtar",
    role: "Creator & Developer",
    origin_badge: "Made with love in India",
    email: "toolocean.site@gmail.com",
    website: null,
    copyright: "© 2026 ClipVault · Naeem Akhtar. All rights reserved.",
    socials: [
      {
        id: "instagram",
        label: "Instagram",
        handle: "@shy.is.character",
        url: "https://instagram.com/shy.is.character",
      },
    ],
    donate: {
      label: "Support ClipVault",
      upi_id: "mdakhtar0@kotakbank",
      payee_name: "Naeem Akhtar",
      currency: "INR",
      presets: [20, 50, 100, 250, 500],
      default_note: "Support ClipVault",
      url: "",
    },
  },
  engine: { yt_dlp_available: true, ffmpeg_available: true },
  limits: { max_batch_urls: 20 },
  platforms: [
    { id: "instagram", name: "Instagram", types: ["Reels", "Posts", "Carousels", "Audio", "Stories*", "Profile Pic*"], example: "https://www.instagram.com/reel/...", note: "Public reels & posts work directly. Stories may require cookies when self-hosting." },
    { id: "youtube", name: "YouTube", types: ["Videos", "Shorts", "4K / HD", "MP3 Audio", "Playlists", "Thumbnails", "Subtitles"], example: "https://www.youtube.com/shorts/...", note: "Full HD, 4K, Shorts, playlists, MP3 audio, and .srt captions." },
    { id: "facebook", name: "Facebook", types: ["Reels", "Watch Videos", "Public Clips", "Audio"], example: "https://fb.watch/...", note: "Supports public Facebook Reels and Watch videos." },
    { id: "x", name: "X (Twitter)", types: ["Videos", "GIFs", "Clips", "Audio"], example: "https://x.com/user/status/...", note: "Works with x.com and twitter.com links." },
    { id: "snapchat", name: "Snapchat", types: ["Spotlight", "Public Stories", "Clips"], example: "https://www.snapchat.com/spotlight/...", note: "Works with public Spotlight links." },
    { id: "tiktok", name: "TikTok", types: ["Videos", "Audio", "Slideshows"], example: "https://www.tiktok.com/@user/video/...", note: "Saves public TikTok videos and soundtracks." },
    { id: "pinterest", name: "Pinterest", types: ["Video Pins", "Idea Pins", "GIFs", "Thumbnails"], example: "https://pin.it/...", note: "Short pin.it and full Pinterest links supported." },
    { id: "reddit", name: "Reddit", types: ["Videos + Audio", "GIFs", "Clips"], example: "https://www.reddit.com/r/.../comments/...", note: "Merges Reddit video and audio into one MP4." },
    { id: "threads", name: "Threads", types: ["Video Posts", "Reels", "Audio"], example: "https://www.threads.net/@user/post/...", note: "Public Threads video posts and reels." },
    { id: "twitch", name: "Twitch", types: ["Clips", "Public VODs", "Audio"], example: "https://clips.twitch.tv/...", note: "Best for clips and highlights." },
    { id: "linkedin", name: "LinkedIn", types: ["Public Videos", "Audio"], example: "https://www.linkedin.com/posts/...", note: "Publicly viewable LinkedIn video posts." },
    { id: "web", name: "1,000+ More Sites", types: ["Vimeo", "Dailymotion", "SoundCloud", "Bilibili", "Tumblr", "Streamable"], example: "https://vimeo.com/...", note: "Powered by yt-dlp extractors." },
  ],
};

const state = {
  view: "download",
  meta: DEFAULT_META,
  urlInput: "",
  inspecting: false,
  inspectError: "",
  media: null,
  studioTab: "video", // video | audio | tools | items
  selectedQuality: "best",
  selectedAudio: "mp3_192",
  compress: "none", // none | balanced | small
  trimStart: "",
  trimEnd: "",
  gifWidth: 480,
  gifFps: 12,
  subtitleLang: "en",
  captionExpanded: false,
  selectedIndices: new Set(),
  activeJob: null,
  unsubscribeJob: null,
  // Batch
  batchText: "",
  batchMode: "video",
  batchQuality: "best",
  batchAudio: "mp3_192",
  batchCompress: "none",
  batchId: null,
  batchJobs: [],
  batchTimer: null,
  batchSubmitting: false,
  batchError: "",
  // Library
  libTab: "history", // history | favorites
  libSearch: "",
  libPlatform: "all",
  // Legal section open target
  openLegal: null,
  // Donate modal
  donateOpen: false,
  donateAmount: 50, // number or null for "Any amount"
  donateCustom: "",
  donateNote: "Support ClipVault",
  // PWA prompt
  deferredInstall: null,
};

function updateThemeButton() {
  const btn = document.getElementById("themeToggleBtn");
  if (!btn) return;
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  btn.innerHTML = isDark ? icons.sun : icons.moon;
  btn.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
  btn.title = isDark ? "Switch to light mode" : "Switch to dark mode";
}

function updateLibraryBadge() {
  const badge = document.getElementById("libraryCountBadge");
  if (!badge) return;
  const total = getHistory().length + getFavorites().length;
  if (total > 0) {
    badge.textContent = total > 99 ? "99+" : String(total);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
}

function renderMobileNav() {
  const nav = document.getElementById("mobileNav");
  if (!nav) return;
  const tabs = [
    ["download", "Save", icons.download],
    ["batch", "Batch", icons.layers],
    ["library", "Library", icons.bookmark],
    ["platforms", "Sites", icons.globe],
    ["about", "About", icons.info],
  ];
  nav.innerHTML = tabs
    .map(
      ([id, label, svg]) => `
      <button type="button" class="mobile-tab ${state.view === id ? "active" : ""}" data-nav="${id}">
        ${svg}
        <span>${label}</span>
      </button>`
    )
    .join("");
}

function applyFooterMeta() {
  const c = state.meta.credits || DEFAULT_META.credits;
  const copy = document.getElementById("footerCopyright");
  if (copy) copy.textContent = `${state.meta.name} v${state.meta.version} · Made by ${c.developer}`;
  const ig = (c.socials || []).find((s) => s.id === "instagram" && s.url);
  const igEl = document.getElementById("footerInstagram");
  if (igEl) {
    if (ig && safeHref(ig.url)) {
      igEl.href = safeHref(ig.url);
      igEl.classList.remove("hidden");
    } else {
      igEl.classList.add("hidden");
    }
  }
  const emailEl = document.getElementById("footerEmail");
  if (emailEl) {
    const cleanEmail = String(c.email || "").trim();
    if (cleanEmail && SAFE_EMAIL_RE.test(cleanEmail)) {
      emailEl.href = `mailto:${encodeURIComponent(cleanEmail).replace(/%40/g, "@")}`;
      emailEl.classList.remove("hidden");
    } else {
      emailEl.classList.add("hidden");
    }
  }
}

function switchView(view, options = {}) {
  state.view = view;
  if (options.openLegal) state.openLegal = options.openLegal;

  document.querySelectorAll(".view-panel").forEach((el) => {
    el.classList.toggle("active", el.id === `view-${view}`);
  });
  document.querySelectorAll(".segmented-nav .nav-pill").forEach((el) => {
    el.classList.toggle("active", el.dataset.nav === view);
  });
  renderMobileNav();

  if (view === "download") renderDownloadView();
  if (view === "batch") renderBatchView();
  if (view === "library") renderLibraryView();
  if (view === "platforms") renderPlatformsView();
  if (view === "about") renderAboutView();

  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ==================== DOWNLOAD VIEW ==================== */

function renderDownloadView() {
  const container = document.getElementById("view-download");
  if (!container) return;

  const detected = detectPlatformClient(extractUrlsClient(state.urlInput, 1)[0] || state.urlInput);
  const quickPlatforms = [
    ["instagram", "Instagram"],
    ["youtube", "YouTube"],
    ["facebook", "Facebook"],
    ["x", "X"],
    ["snapchat", "Snapchat"],
    ["tiktok", "TikTok"],
    ["pinterest", "Pinterest"],
    ["reddit", "Reddit"],
    ["threads", "Threads"],
  ];

  const recent = getHistory().slice(0, 3);

  container.innerHTML = `
    <div class="hero">
      <h1 class="hero-title">Save media, effortlessly.</h1>
      <p class="hero-subtitle">
        Reels, Shorts, videos, carousels, audio, GIFs, captions, and cover photos — cleanly organized from one minimal place.
      </p>

      <form id="inspectForm" autocomplete="off">
        <div class="command-bar">
          <div class="command-lead" id="commandLeadIcon" aria-hidden="true">
            ${detected ? platformIcon(detected.id) : icons.link}
          </div>
          <label for="urlInput" class="sr-only">Paste media URL</label>
          <input
            id="urlInput"
            class="command-input"
            type="text"
            inputmode="url"
            placeholder="Paste link from any app..."
            value="${esc(state.urlInput)}"
          />
          <div class="command-actions">
            ${
              state.urlInput
                ? `<button type="button" class="clear-chip" id="clearUrlBtn" aria-label="Clear link" title="Clear">${icons.x}</button>`
                : ""
            }
            <button type="button" class="paste-chip" id="smartPasteBtn" title="Smart paste from clipboard">
              ${icons.clipboard}
              <span>Paste</span>
            </button>
            <button type="submit" class="btn btn-primary" id="fetchBtn" ${state.inspecting ? "disabled" : ""}>
              ${state.inspecting ? `<span class="spinner" aria-hidden="true"></span><span>Fetching…</span>` : `<span>Fetch</span>`}
            </button>
          </div>
        </div>
        <div class="command-meta">
          <span class="command-detected" id="commandDetectedText">
            ${detected ? `Detected: ${esc(detected.name)}` : "Smart Paste extracts the link even from full captions"}
          </span>
          <span><span class="shortcut-hint">Shortcut <span class="kbd">⌘K</span> · </span>Multiple links? <button type="button" class="footer-link" data-nav="batch" style="color:var(--accent);font-weight:560;">Open Batch</button></span>
        </div>
      </form>

      <div class="platform-dock" aria-label="Supported platforms">
        ${quickPlatforms
          .map(
            ([id, label]) => `
            <button type="button" class="platform-chip" data-platform-hint="${id}">
              ${platformIcon(id)}
              <span>${label}</span>
            </button>`
          )
          .join("")}
        <button type="button" class="platform-chip" data-nav="platforms">
          <span>+1,000 more</span>
        </button>
      </div>
    </div>

    ${
      isStaticHostNoBackend()
        ? `<div class="inline-alert info" role="status">
            ${icons.info}
            <div class="inline-alert-body">
              <div class="inline-alert-title">Live UI on GitHub Pages — connect a backend to download</div>
              <div>GitHub Pages only hosts static UI files (not Python / <code>yt-dlp</code> / <code>ffmpeg</code>). Deploy the included <code>render.yaml</code> Docker service on Render.com (or run <code>./start.sh</code> locally) and paste its URL in <button type="button" class="footer-link" data-nav="about" style="color:var(--accent);font-weight:600;">About → Server Connection</button>.</div>
            </div>
          </div>`
        : ""
    }

    ${
      state.inspectError
        ? `<div class="inline-alert error" role="alert">
            ${icons.alert}
            <div class="inline-alert-body">
              <div class="inline-alert-title">Couldn’t fetch this link</div>
              <div>${esc(state.inspectError)}</div>
            </div>
          </div>`
        : ""
    }

    ${state.inspecting ? renderSkeletonCard() : ""}
    ${!state.inspecting && state.media ? renderResultCard(state.media) : ""}

    ${
      !state.media && !state.inspecting && recent.length > 0
        ? `<section class="recent-section" aria-label="Recent saves">
            <div class="section-bar">
              <h3>Recent Saves</h3>
              <button type="button" class="btn btn-ghost btn-sm" data-nav="library">View Library</button>
            </div>
            <div class="library-grid">
              ${recent.map((item) => renderLibraryCardHtml(item, false)).join("")}
            </div>
          </section>`
        : ""
    }

    <section class="feature-strip" aria-label="Key capabilities">
      <div class="feature-item">
        <h3>Every Platform in One Bar</h3>
        <p>Works across Instagram, YouTube, Facebook, X, Snapchat, TikTok, Pinterest, Reddit, Threads, Twitch, and 1,000+ public sources.</p>
      </div>
      <div class="feature-item">
        <h3>Precision Media Tools</h3>
        <p>Choose up to 4K MP4, extract MP3/M4A/WAV audio, trim exact segments, compress for sharing, export GIFs, or save covers and subtitles.</p>
      </div>
      <div class="feature-item">
        <h3>Private by Default</h3>
        <p>No sign-up, no tracking, no clutter. Your History and Favorites stay strictly inside your browser, and server temp files expire automatically.</p>
      </div>
    </section>
  `;

  bindDownloadEvents();
}

function renderSkeletonCard() {
  return `
    <div class="surface skeleton-card" aria-label="Loading media details">
      <div class="skeleton-block" style="height:260px;"></div>
      <div style="display:flex;flex-direction:column;gap:14px;padding-top:6px;">
        <div class="skeleton-block" style="height:34px;width:220px;border-radius:999px;"></div>
        <div class="skeleton-block" style="height:46px;width:100%;"></div>
        <div class="skeleton-block" style="height:46px;width:100%;"></div>
        <div class="skeleton-block" style="height:46px;width:100%;"></div>
        <div class="skeleton-block" style="height:46px;width:100%;border-radius:999px;margin-top:auto;"></div>
      </div>
    </div>
  `;
}

function renderResultCard(media) {
  const thumbSrc = media.thumbnail ? proxyThumbUrl(media.thumbnail) : "";
  const isLandscape = media.platform === "youtube" && !/\/shorts\//i.test(media.url);
  const fav = isFavorite(media.url);
  const hasEntries = media.kind === "collection" && Array.isArray(media.entries) && media.entries.length > 0;
  const isProfile = media.kind === "profile";
  const hasCaption = Boolean((media.description || "").trim());
  const hashtags = Array.isArray(media.hashtags) ? media.hashtags : [];

  const stats = [];
  if (media.view_count != null) stats.push(`${formatCompactNumber(media.view_count)} views`);
  if (media.like_count != null) stats.push(`${formatCompactNumber(media.like_count)} ${(media.stat_label || "likes").toLowerCase()}`);
  if (media.comment_count != null) stats.push(`${formatCompactNumber(media.comment_count)} comments`);
  if (media.upload_date) stats.push(formatUploadDate(media.upload_date));

  const tabs = [];
  if (isProfile) {
    tabs.push(["profile", "Profile Photo"]);
  } else if (hasEntries) {
    tabs.push(["items", `Items (${media.entries.length})`]);
    tabs.push(["video", "Video"]);
    tabs.push(["audio", "Audio"]);
  } else {
    if (media.video_qualities && media.video_qualities.length > 0) tabs.push(["video", "Video"]);
    tabs.push(["audio", "Audio"]);
    tabs.push(["tools", "Tools"]);
  }
  if (!tabs.some(([id]) => id === state.studioTab)) {
    state.studioTab = tabs[0][0];
  }

  return `
    <article class="surface result-card" id="resultCard">
      <div class="result-grid">
        <div class="result-media-col">
          <div class="thumb-frame ${isLandscape ? "landscape" : ""}">
            ${
              thumbSrc
                ? `<img src="${esc(thumbSrc)}" alt="${esc(media.title)}" loading="eager" referrerpolicy="no-referrer" />`
                : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--ink-tertiary);">${icons.film}</div>`
            }
            <span class="thumb-platform-badge">
              ${platformIcon(media.platform)}
              <span>${esc(media.platform_name)}</span>
            </span>
            ${media.duration ? `<span class="thumb-overlay-badge">${formatDuration(media.duration)}</span>` : ""}
          </div>

          <div class="media-meta-block">
            <h2>${esc(media.title)}</h2>
            <div class="media-creator">
              ${esc(media.uploader)}${media.uploader_handle ? ` · ${esc(media.uploader_handle)}` : ""}
            </div>
            ${stats.length ? `<div class="media-stats">${stats.map((s) => `<span>${esc(s)}</span>`).join("")}</div>` : ""}
          </div>

          <div class="quick-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="favToggleBtn" aria-pressed="${fav}">
              ${fav ? icons.starFilled : icons.star}
              <span>${fav ? "Saved" : "Favorite"}</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" id="copyLinkBtn">
              ${icons.copy}<span>Link</span>
            </button>
            ${
              media.thumbnail
                ? `<button type="button" class="btn btn-secondary btn-sm" id="quickThumbBtn">${icons.image}<span>Cover</span></button>`
                : ""
            }
          </div>
        </div>

        <div class="result-studio-col">
          <div class="studio-tabs" role="tablist" aria-label="Download options">
            ${tabs
              .map(
                ([id, label]) => `
                <button type="button" role="tab" aria-selected="${state.studioTab === id}" class="studio-tab ${state.studioTab === id ? "active" : ""}" data-studio-tab="${id}">
                  ${esc(label)}
                </button>`
              )
              .join("")}
          </div>

          ${renderStudioTabBody(media, isProfile, hasEntries)}

          <div style="margin-top:auto;padding-top:4px;display:flex;flex-direction:column;gap:8px;">
            ${renderPrimaryActionButton(media, isProfile, hasEntries)}
          </div>
        </div>
      </div>

      ${state.activeJob ? renderProgressDrawer(state.activeJob) : ""}

      ${
        hasCaption || hashtags.length
          ? `<div class="caption-box">
              <div class="caption-header">
                <span class="field-label">${hasCaption ? "Caption & Hashtags" : "Hashtags"}</span>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  ${hasCaption ? `<button type="button" class="btn btn-ghost btn-sm" id="copyCaptionBtn">${icons.copy}<span>Copy caption</span></button>` : ""}
                  ${hashtags.length ? `<button type="button" class="btn btn-ghost btn-sm" id="copyTagsBtn">${icons.hash}<span>Copy hashtags (${hashtags.length})</span></button>` : ""}
                  ${hasCaption && media.description.length > 220 ? `<button type="button" class="btn btn-ghost btn-sm" id="toggleCaptionBtn">${state.captionExpanded ? "Less" : "More"}</button>` : ""}
                </div>
              </div>
              ${hasCaption ? `<p class="caption-text ${state.captionExpanded ? "expanded" : ""}">${esc(media.description)}</p>` : ""}
              ${
                hashtags.length
                  ? `<div class="hashtag-row">
                      ${hashtags.map((tag) => `<button type="button" class="tag-chip" data-copy-tag="${esc(tag)}" title="Click to copy">${esc(tag)}</button>`).join("")}
                    </div>`
                  : ""
              }
            </div>`
          : ""
      }
    </article>
  `;
}

function renderStudioTabBody(media, isProfile, hasEntries) {
  if (isProfile) {
    return `
      <div class="tool-section">
        <div class="tool-title">${icons.user}<span>HD Profile Photo</span></div>
        <p style="margin:0;font-size:13.5px;color:var(--ink-secondary);line-height:1.5;">
          Save the highest publicly available profile picture for <strong>${esc(media.uploader_handle || media.uploader)}</strong> as a clean JPG image.
        </p>
      </div>
    `;
  }

  if (state.studioTab === "items" && hasEntries) {
    const selectedCount = state.selectedIndices.size;
    return `
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div class="entries-toolbar">
          <span class="tabular"><strong>${selectedCount}</strong> of ${media.entries.length} selected${media.total_entries > media.entries.length ? ` (first ${media.entries.length} loaded)` : ""}</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-ghost btn-sm" id="selectAllEntriesBtn">Select all</button>
            <button type="button" class="btn btn-ghost btn-sm" id="clearEntriesBtn">Clear</button>
          </div>
        </div>
        <div class="entries-grid">
          ${media.entries
            .map((entry) => {
              const sel = state.selectedIndices.has(entry.index);
              const t = entry.thumbnail ? proxyThumbUrl(entry.thumbnail) : "";
              return `
                <button type="button" class="entry-tile ${sel ? "selected" : ""}" data-entry-idx="${entry.index}" title="${esc(entry.title)}">
                  ${t ? `<img src="${esc(t)}" alt="${esc(entry.title)}" loading="lazy" />` : `<div style="aspect-ratio:16/10;background:var(--bg-tertiary);"></div>`}
                  <span class="entry-check">${sel ? icons.check : ""}</span>
                  <div class="entry-tile-info">${entry.index}. ${esc(entry.title)}</div>
                </button>`;
            })
            .join("")}
        </div>
        <div class="field-row">
          <span class="field-label">Per-item quality</span>
          <div class="mini-seg">
            ${[["best", "Best"], ["1080", "1080p"], ["720", "720p"]]
              .map(([k, l]) => `<button type="button" class="${state.selectedQuality === k ? "active" : ""}" data-quality-opt="${k}">${l}</button>`)
              .join("")}
          </div>
        </div>
      </div>
    `;
  }

  if (state.studioTab === "video") {
    const qualities = media.video_qualities || [];
    if (!qualities.some((q) => q.key === state.selectedQuality) && qualities[0]) {
      state.selectedQuality = qualities[0].key;
    }
    return `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div class="option-list" role="radiogroup" aria-label="Video quality">
          ${qualities
            .map(
              (q) => `
              <button type="button" role="radio" aria-checked="${state.selectedQuality === q.key}" class="option-row ${state.selectedQuality === q.key ? "selected" : ""}" data-quality-opt="${esc(q.key)}">
                <div class="option-left">
                  <span class="radio-dot" aria-hidden="true"></span>
                  <div>
                    <div class="option-label">${esc(q.label)}</div>
                    <div class="option-note">${esc(q.note || "MP4")}</div>
                  </div>
                </div>
                <span class="option-size">${q.filesize ? `~${formatBytes(q.filesize)}` : "Auto"}</span>
              </button>`
            )
            .join("")}
        </div>

        ${
          !hasEntries
            ? `<div class="field-row">
                <span class="field-label">File optimization</span>
                <div class="mini-seg" role="group" aria-label="Compression level">
                  ${[["none", "Original"], ["balanced", "Balanced"], ["small", "Compact"]]
                    .map(([k, l]) => `<button type="button" class="${state.compress === k ? "active" : ""}" data-compress-opt="${k}">${l}</button>`)
                    .join("")}
                </div>
              </div>`
            : ""
        }
      </div>
    `;
  }

  if (state.studioTab === "audio") {
    const audioOpts = media.audio_options || [];
    return `
      <div class="option-list" role="radiogroup" aria-label="Audio format">
        ${audioOpts
          .map(
            (a) => `
            <button type="button" role="radio" aria-checked="${state.selectedAudio === a.key}" class="option-row ${state.selectedAudio === a.key ? "selected" : ""}" data-audio-opt="${esc(a.key)}">
              <div class="option-left">
                <span class="radio-dot" aria-hidden="true"></span>
                <div>
                  <div class="option-label">${esc(a.label)}</div>
                  <div class="option-note">${esc(a.note)}</div>
                </div>
              </div>
              <span class="option-size">${esc(a.codec.toUpperCase())}</span>
            </button>`
          )
          .join("")}
      </div>
    `;
  }

  // Tools tab
  const subs = media.subtitles || [];
  if (subs.length && !subs.some((s) => s.lang === state.subtitleLang)) {
    state.subtitleLang = subs[0].lang;
  }
  return `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div class="tool-section">
        <div class="tool-title-row">
          <span class="tool-title">${icons.scissors}<span>Trim Segment (optional)</span></span>
          ${media.duration ? `<span class="option-note tabular">Total ${formatDuration(media.duration)}</span>` : ""}
        </div>
        <div class="trim-inputs">
          <div class="input-box">
            <label for="trimStartInput">Start (seconds)</label>
            <input id="trimStartInput" class="text-input tabular" type="number" min="0" step="0.5" placeholder="0" value="${esc(state.trimStart)}" />
          </div>
          <div class="input-box">
            <label for="trimEndInput">End (seconds)</label>
            <input id="trimEndInput" class="text-input tabular" type="number" min="0" step="0.5" placeholder="${media.duration ? Math.round(media.duration) : "full"}" value="${esc(state.trimEnd)}" />
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="downloadTrimVideoBtn">${icons.download}<span>Save Trimmed MP4</span></button>
          <button type="button" class="btn btn-secondary btn-sm" id="downloadTrimAudioBtn">${icons.music}<span>Save Trimmed MP3</span></button>
        </div>
      </div>

      ${
        media.supports_gif
          ? `<div class="tool-section">
              <div class="tool-title-row">
                <span class="tool-title">${icons.sparkles}<span>Export Animated GIF</span></span>
                <span class="option-note">Up to 30s clip</span>
              </div>
              <div class="field-row">
                <span class="field-label">Width</span>
                <div class="mini-seg">
                  ${[360, 480, 640]
                    .map((w) => `<button type="button" class="${state.gifWidth === w ? "active" : ""}" data-gif-width="${w}">${w}px</button>`)
                    .join("")}
                </div>
              </div>
              <div class="field-row">
                <span class="field-label">Frame rate</span>
                <div class="mini-seg">
                  ${[10, 12, 15]
                    .map((fps) => `<button type="button" class="${state.gifFps === fps ? "active" : ""}" data-gif-fps="${fps}">${fps} fps</button>`)
                    .join("")}
                </div>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" id="downloadGifBtn" style="align-self:flex-start;">
                ${icons.download}<span>Create & Download GIF</span>
              </button>
            </div>`
          : ""
      }

      ${
        subs.length
          ? `<div class="tool-section">
              <div class="tool-title">${icons.subtitles}<span>Subtitles / Captions (.srt)</span></div>
              <div style="display:flex;gap:8px;align-items:center;">
                <select id="subtitleLangSelect" class="select-input" aria-label="Subtitle language">
                  ${subs.map((s) => `<option value="${esc(s.lang)}" ${state.subtitleLang === s.lang ? "selected" : ""}>${esc(s.label)}</option>`).join("")}
                </select>
                <button type="button" class="btn btn-secondary btn-sm" id="downloadSubBtn" style="flex-shrink:0;">${icons.download}<span>.SRT</span></button>
              </div>
            </div>`
          : ""
      }
    </div>
  `;
}

function renderPrimaryActionButton(media, isProfile, hasEntries) {
  const busy = state.activeJob && ["queued", "running"].includes(state.activeJob.status);
  if (isProfile) {
    return `<button type="button" class="btn btn-primary btn-lg btn-block" id="primaryDownloadBtn" ${busy ? "disabled" : ""}>
      ${icons.download}<span>Download HD Profile Photo</span>
    </button>`;
  }
  if (state.studioTab === "items" && hasEntries) {
    const count = state.selectedIndices.size;
    return `<button type="button" class="btn btn-primary btn-lg btn-block" id="primaryDownloadBtn" ${busy || count === 0 ? "disabled" : ""}>
      ${icons.download}<span>Download ${count} Item${count === 1 ? "" : "s"}${count > 1 ? " (ZIP)" : ""}</span>
    </button>`;
  }
  if (state.studioTab === "audio") {
    const opt = (media.audio_options || []).find((a) => a.key === state.selectedAudio);
    return `<button type="button" class="btn btn-primary btn-lg btn-block" id="primaryDownloadBtn" ${busy ? "disabled" : ""}>
      ${icons.download}<span>Download ${esc(opt ? opt.label : "Audio")}</span>
    </button>`;
  }
  if (state.studioTab === "tools") {
    return `<button type="button" class="btn btn-primary btn-lg btn-block" id="quickThumbBtnPrimary" ${busy || !media.thumbnail ? "disabled" : ""}>
      ${icons.image}<span>Download High-Res Cover (JPG)</span>
    </button>`;
  }
  const q = (media.video_qualities || []).find((x) => x.key === state.selectedQuality);
  const compSuffix = state.compress === "small" ? " · Compact" : state.compress === "balanced" ? " · Balanced" : "";
  return `<button type="button" class="btn btn-primary btn-lg btn-block" id="primaryDownloadBtn" ${busy ? "disabled" : ""}>
    ${icons.download}<span>Download MP4 · ${esc(q ? q.label : "Best")}${compSuffix}</span>
  </button>`;
}

function renderProgressDrawer(job) {
  const isDone = job.status === "completed";
  const isErr = job.status === "failed" || job.status === "cancelled";
  const isBusy = job.status === "queued" || job.status === "running";
  const pct = isDone ? 100 : Math.max(3, Math.min(100, job.progress || 0));

  return `
    <div class="progress-drawer" id="progressDrawer">
      <div class="progress-top">
        <span class="progress-stage">
          ${isBusy ? `<span class="spinner"></span>` : isDone ? `<span style="color:var(--success);display:inline-flex;">${icons.check}</span>` : `<span style="color:var(--danger);display:inline-flex;">${icons.alert}</span>`}
          <span>${esc(job.stage || job.status)}${job.filename && isDone ? ` — ${esc(job.filename)}` : ""}</span>
        </span>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${isBusy ? `<button type="button" class="btn btn-ghost btn-sm" id="cancelJobBtn">Cancel</button>` : ""}
          ${isDone && job.download_url ? `<button type="button" class="btn btn-primary btn-sm" id="saveJobFileBtn">${icons.download}<span>Save File</span></button>` : ""}
          ${isDone ? `<button type="button" class="btn btn-secondary btn-sm" id="resetAfterDoneBtn">New Link</button>` : ""}
        </div>
      </div>
      <div class="progress-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
        <div class="progress-fill ${isDone ? "done" : isErr ? "error" : ""}" style="width:${pct}%"></div>
      </div>
      <div class="progress-meta">
        <span>${esc(isErr ? (job.error || job.message) : job.message)}</span>
        <span>
          ${isDone && job.file_size ? formatBytes(job.file_size) : ""}
          ${isBusy && job.speed ? `${formatSpeed(job.speed)}${job.eta != null ? ` · ETA ${job.eta}s` : ""}` : ""}
          ${isBusy ? ` ${pct}%` : ""}
        </span>
      </div>
    </div>
  `;
}

function bindDownloadEvents() {
  const input = document.getElementById("urlInput");
  const form = document.getElementById("inspectForm");
  const pasteBtn = document.getElementById("smartPasteBtn");
  const clearBtn = document.getElementById("clearUrlBtn");

  if (input) {
    input.addEventListener("input", () => {
      state.urlInput = input.value;
      const firstUrl = extractUrlsClient(state.urlInput, 1)[0] || state.urlInput;
      const det = detectPlatformClient(firstUrl);
      const lead = document.getElementById("commandLeadIcon");
      const meta = document.getElementById("commandDetectedText");
      if (lead) lead.innerHTML = det ? platformIcon(det.id) : icons.link;
      if (meta) meta.textContent = det ? `Detected: ${det.name}` : "Smart Paste extracts the link even from full captions";
    });
  }

  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      await handleInspect(state.urlInput);
    });
  }

  if (pasteBtn) {
    pasteBtn.addEventListener("click", async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (!text) {
          showToast("Clipboard is empty");
          return;
        }
        const urls = extractUrlsClient(text, 5);
        if (urls.length > 1) {
          state.batchText = text;
          showToast(`Found ${urls.length} links — opened Batch`);
          switchView("batch");
          return;
        }
        state.urlInput = urls[0] || text.trim();
        renderDownloadView();
        if (urls[0]) await handleInspect(urls[0]);
      } catch {
        input?.focus();
        showToast("Allow clipboard access or press Ctrl/⌘+V");
      }
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      resetDownloader();
    });
  }

  document.querySelectorAll("[data-platform-hint]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.platformHint;
      const p = state.meta.platforms.find((x) => x.id === id);
      if (p) {
        if (input) {
          input.placeholder = `Paste ${p.name} link (e.g. ${p.example})`;
          input.focus();
        }
        showToast(`${p.name}: ${p.types.slice(0, 3).join(", ")}`);
      }
    });
  });

  // Result card bindings
  document.querySelectorAll("[data-studio-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.studioTab = btn.dataset.studioTab;
      renderDownloadView();
    });
  });
  document.querySelectorAll("[data-quality-opt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedQuality = btn.dataset.qualityOpt;
      renderDownloadView();
    });
  });
  document.querySelectorAll("[data-audio-opt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedAudio = btn.dataset.audioOpt;
      renderDownloadView();
    });
  });
  document.querySelectorAll("[data-compress-opt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.compress = btn.dataset.compressOpt;
      renderDownloadView();
    });
  });
  document.querySelectorAll("[data-gif-width]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.gifWidth = Number(btn.dataset.gifWidth);
      renderDownloadView();
    });
  });
  document.querySelectorAll("[data-gif-fps]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.gifFps = Number(btn.dataset.gifFps);
      renderDownloadView();
    });
  });

  const trimStart = document.getElementById("trimStartInput");
  const trimEnd = document.getElementById("trimEndInput");
  if (trimStart) trimStart.addEventListener("input", () => (state.trimStart = trimStart.value));
  if (trimEnd) trimEnd.addEventListener("input", () => (state.trimEnd = trimEnd.value));

  const subSelect = document.getElementById("subtitleLangSelect");
  if (subSelect) subSelect.addEventListener("change", () => (state.subtitleLang = subSelect.value));

  document.querySelectorAll("[data-entry-idx]").forEach((tile) => {
    tile.addEventListener("click", () => {
      const idx = Number(tile.dataset.entryIdx);
      if (state.selectedIndices.has(idx)) state.selectedIndices.delete(idx);
      else state.selectedIndices.add(idx);
      renderDownloadView();
    });
  });
  document.getElementById("selectAllEntriesBtn")?.addEventListener("click", () => {
    if (state.media?.entries) {
      state.selectedIndices = new Set(state.media.entries.map((e) => e.index));
      renderDownloadView();
    }
  });
  document.getElementById("clearEntriesBtn")?.addEventListener("click", () => {
    state.selectedIndices.clear();
    renderDownloadView();
  });

  // Quick actions
  document.getElementById("favToggleBtn")?.addEventListener("click", () => {
    if (!state.media) return;
    const res = toggleFavorite(state.media);
    updateLibraryBadge();
    showToast(res.added ? "Added to Favorites" : "Removed from Favorites");
    renderDownloadView();
  });
  document.getElementById("copyLinkBtn")?.addEventListener("click", () => {
    if (state.media) copyText(state.media.url, "Link copied");
  });
  document.getElementById("copyCaptionBtn")?.addEventListener("click", () => {
    if (state.media?.description) copyText(state.media.description, "Caption copied");
  });
  document.getElementById("copyTagsBtn")?.addEventListener("click", () => {
    if (state.media?.hashtags?.length) copyText(state.media.hashtags.join(" "), "Hashtags copied");
  });
  document.getElementById("toggleCaptionBtn")?.addEventListener("click", () => {
    state.captionExpanded = !state.captionExpanded;
    renderDownloadView();
  });
  document.querySelectorAll("[data-copy-tag]").forEach((btn) => {
    btn.addEventListener("click", () => copyText(btn.dataset.copyTag, `Copied ${btn.dataset.copyTag}`));
  });

  // Downloads
  document.getElementById("primaryDownloadBtn")?.addEventListener("click", () => triggerMainDownload());
  document.getElementById("quickThumbBtn")?.addEventListener("click", () => startSingleJob({ mode: "thumbnail" }, "Cover JPG"));
  document.getElementById("quickThumbBtnPrimary")?.addEventListener("click", () => startSingleJob({ mode: "thumbnail" }, "Cover JPG"));
  document.getElementById("downloadTrimVideoBtn")?.addEventListener("click", () =>
    startSingleJob(
      { mode: "video", quality: state.selectedQuality, compress: state.compress, ...getTrimPayload() },
      "Trimmed MP4"
    )
  );
  document.getElementById("downloadTrimAudioBtn")?.addEventListener("click", () =>
    startSingleJob({ mode: "audio", audio_format: state.selectedAudio, ...getTrimPayload() }, "Trimmed Audio")
  );
  document.getElementById("downloadGifBtn")?.addEventListener("click", () =>
    startSingleJob(
      { mode: "gif", gif_fps: state.gifFps, gif_width: state.gifWidth, ...getTrimPayload() },
      `GIF ${state.gifWidth}px`
    )
  );
  document.getElementById("downloadSubBtn")?.addEventListener("click", () =>
    startSingleJob({ mode: "subtitle", subtitle_lang: state.subtitleLang }, `Subtitles (${state.subtitleLang})`)
  );

  document.getElementById("cancelJobBtn")?.addEventListener("click", async () => {
    if (state.activeJob?.id) {
      await cancelJob(state.activeJob.id).catch((err) => showToast(err.message || "Could not cancel job"));
    }
  });
  document.getElementById("saveJobFileBtn")?.addEventListener("click", (e) => {
    if (state.activeJob) saveJobFile(state.activeJob, e.currentTarget);
  });
  document.getElementById("resetAfterDoneBtn")?.addEventListener("click", () => resetDownloader());

  bindLibraryCardActions();
}

const CHUNK_THRESHOLD_BYTES = 3_200_000; // Auto-chunk above ~3.2 MB to avoid 4 MB proxy cutoffs

async function saveJobFile(job, buttonEl = null) {
  if (!job || !job.id) return;
  if (!job.file_size || job.file_size <= CHUNK_THRESHOLD_BYTES) {
    if (job.download_url) triggerFileDownload(job.download_url, job.filename);
    return;
  }
  const origHtml = buttonEl ? buttonEl.innerHTML : null;
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.innerHTML = `<span class="spinner"></span><span>Saving 0%</span>`;
  }
  try {
    await downloadInChunks(`/api/jobs/${encodeURIComponent(job.id)}/chunk`, {
      mime: job.mime,
      filename: job.filename,
      onProgress: (pct) => {
        if (buttonEl) {
          const span = buttonEl.querySelector("span:last-child");
          if (span) span.textContent = `Saving ${pct}%`;
        }
      },
    });
    showToast(`Saved ${job.filename || "file"} (${formatBytes(job.file_size)})`);
  } catch (err) {
    showToast(err.message || "Chunk save failed — try direct download on a local browser");
  } finally {
    if (buttonEl && origHtml) {
      buttonEl.disabled = false;
      buttonEl.innerHTML = origHtml;
    }
  }
}

function getTrimPayload() {
  const s = state.trimStart !== "" ? Number(state.trimStart) : null;
  const e = state.trimEnd !== "" ? Number(state.trimEnd) : null;
  return {
    trim_start: s != null && Number.isFinite(s) && s >= 0 ? s : null,
    trim_end: e != null && Number.isFinite(e) && e > 0 ? e : null,
  };
}

function resetDownloader() {
  if (state.unsubscribeJob) {
    state.unsubscribeJob();
    state.unsubscribeJob = null;
  }
  state.urlInput = "";
  state.inspectError = "";
  state.media = null;
  state.activeJob = null;
  state.trimStart = "";
  state.trimEnd = "";
  state.captionExpanded = false;
  state.selectedIndices.clear();
  renderDownloadView();
  document.getElementById("urlInput")?.focus();
}

async function handleInspect(rawText) {
  const cleaned = (rawText || "").trim();
  const extracted = extractUrlsClient(cleaned, 1)[0] || cleaned;
  if (!extracted) {
    state.inspectError = "Paste a public link from Instagram, YouTube, Facebook, X, Snapchat, or another supported site.";
    renderDownloadView();
    return;
  }
  if (state.unsubscribeJob) {
    state.unsubscribeJob();
    state.unsubscribeJob = null;
  }
  state.urlInput = extracted;
  state.inspecting = true;
  state.inspectError = "";
  state.media = null;
  state.activeJob = null;
  state.trimStart = "";
  state.trimEnd = "";
  state.captionExpanded = false;
  renderDownloadView();

  try {
    const data = await inspectMedia(extracted);
    state.media = data;
    const settings = getSettings();
    if (data.kind === "profile") {
      state.studioTab = "profile";
    } else if (data.kind === "collection" && data.entries?.length) {
      state.studioTab = "items";
      state.selectedIndices = new Set(data.entries.map((e) => e.index));
    } else if (data.kind === "audio" || settings.defaultMode === "audio") {
      state.studioTab = "audio";
    } else {
      state.studioTab = "video";
    }
    if (data.video_qualities?.some((q) => q.key === settings.defaultQuality)) {
      state.selectedQuality = settings.defaultQuality;
    } else if (data.video_qualities?.[0]) {
      state.selectedQuality = data.video_qualities[0].key;
    }
  } catch (err) {
    state.inspectError = err.message || "Could not inspect that link.";
  } finally {
    state.inspecting = false;
    renderDownloadView();
  }
}

function triggerMainDownload() {
  if (!state.media) return;
  if (state.media.kind === "profile") {
    startSingleJob({ mode: "thumbnail" }, "Profile Photo");
    return;
  }
  if (state.studioTab === "items" && state.media.kind === "collection") {
    const indices = [...state.selectedIndices].sort((a, b) => a - b);
    if (!indices.length) {
      showToast("Select at least one item");
      return;
    }
    startSingleJob(
      { mode: "multi", quality: state.selectedQuality, selected_indices: indices },
      `${indices.length} Items`
    );
    return;
  }
  if (state.studioTab === "audio") {
    const opt = (state.media.audio_options || []).find((a) => a.key === state.selectedAudio);
    startSingleJob({ mode: "audio", audio_format: state.selectedAudio }, opt ? opt.label : "Audio");
    return;
  }
  const q = (state.media.video_qualities || []).find((x) => x.key === state.selectedQuality);
  startSingleJob(
    { mode: "video", quality: state.selectedQuality, compress: state.compress },
    `MP4 · ${q ? q.label : "Best"}`
  );
}

async function startSingleJob(overrides, formatLabel) {
  if (!state.media) return;
  if (state.unsubscribeJob) {
    state.unsubscribeJob();
    state.unsubscribeJob = null;
  }
  try {
    const job = await startDownloadJob({
      url: state.media.url,
      mode: overrides.mode || "video",
      quality: overrides.quality || "best",
      audio_format: overrides.audio_format || "mp3_192",
      compress: overrides.compress || "none",
      trim_start: overrides.trim_start ?? null,
      trim_end: overrides.trim_end ?? null,
      gif_fps: overrides.gif_fps || 12,
      gif_width: overrides.gif_width || 480,
      subtitle_lang: overrides.subtitle_lang || "en",
      selected_indices: overrides.selected_indices || null,
    });
    state.activeJob = job;
    renderDownloadView();

    state.unsubscribeJob = subscribeJobEvents(
      job.id,
      (updated) => {
        state.activeJob = updated;
        const drawer = document.getElementById("progressDrawer");
        if (drawer) drawer.outerHTML = renderProgressDrawer(updated);
        else renderDownloadView();
        document.getElementById("cancelJobBtn")?.addEventListener("click", () =>
          cancelJob(updated.id).catch((err) => showToast(err.message || "Could not cancel job"))
        );
        document.getElementById("saveJobFileBtn")?.addEventListener("click", (e) => saveJobFile(updated, e.currentTarget));
        document.getElementById("resetAfterDoneBtn")?.addEventListener("click", () => resetDownloader());

        if (updated.status === "completed") {
          const btn = document.getElementById("primaryDownloadBtn");
          if (btn) btn.disabled = false;
          addHistoryItem({
            ...state.media,
            formatLabel,
            mode: overrides.mode || "video",
            fileSize: updated.file_size,
          });
          updateLibraryBadge();
          if (getSettings().autoDownloadFile && updated.download_url) {
            saveJobFile(updated, document.getElementById("saveJobFileBtn"));
          }
          showToast("Ready to save");
        } else if (updated.status === "failed" || updated.status === "cancelled") {
          const btn = document.getElementById("primaryDownloadBtn");
          if (btn) btn.disabled = false;
        }
      },
      (err) => {
        showToast(err.message || "Lost connection to download job");
      }
    );
  } catch (err) {
    showToast(err.message || "Could not start download");
  }
}

/* ==================== BATCH VIEW ==================== */

function renderBatchView() {
  const container = document.getElementById("view-batch");
  if (!container) return;

  const detected = extractUrlsClient(state.batchText, state.meta.limits?.max_batch_urls || 20);
  const completedCount = state.batchJobs.filter((j) => j.status === "completed").length;

  container.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Batch Queue</h1>
      <p class="page-subtitle">Paste up to ${state.meta.limits?.max_batch_urls || 20} links at once — even inside messy chat messages or notes — and save them together or as a single ZIP.</p>
    </div>

    <div class="surface batch-card">
      <div class="input-box">
        <label for="batchTextarea">Links (one per line or pasted text)</label>
        <textarea
          id="batchTextarea"
          class="textarea-input"
          placeholder="https://www.instagram.com/reel/...&#10;https://www.youtube.com/shorts/...&#10;https://x.com/user/status/..."
        >${esc(state.batchText)}</textarea>
      </div>

      <div class="batch-detected ${detected.length ? "" : "hidden"}" id="batchDetectedWrap">
        ${renderBatchDetectedHtml(detected)}
      </div>

      <div class="batch-controls">
        <div class="batch-controls-top">
          <div class="mini-seg">
            <button type="button" class="${state.batchMode === "video" ? "active" : ""}" data-batch-mode="video">Video MP4</button>
            <button type="button" class="${state.batchMode === "audio" ? "active" : ""}" data-batch-mode="audio">Audio MP3</button>
          </div>
          <div class="batch-actions">
            <button type="button" class="btn btn-secondary ${state.batchText.trim() ? "" : "hidden"}" id="clearBatchBtn">Clear</button>
            <button type="button" class="btn btn-primary" id="startBatchBtn" ${detected.length === 0 || state.batchSubmitting ? "disabled" : ""}>
              ${state.batchSubmitting ? `<span class="spinner"></span>` : icons.download}
              <span>Start Queue${detected.length ? ` (${detected.length})` : ""}</span>
            </button>
          </div>
        </div>

        ${
          state.batchMode === "video"
            ? `<div class="batch-select-grid">
                <select id="batchQualitySel" class="select-input" aria-label="Batch video quality">
                  <option value="best" ${state.batchQuality === "best" ? "selected" : ""}>Best Quality</option>
                  <option value="1080" ${state.batchQuality === "1080" ? "selected" : ""}>1080p Full HD</option>
                  <option value="720" ${state.batchQuality === "720" ? "selected" : ""}>720p HD</option>
                  <option value="480" ${state.batchQuality === "480" ? "selected" : ""}>480p SD</option>
                </select>
                <select id="batchCompressSel" class="select-input" aria-label="Batch file size">
                  <option value="none" ${state.batchCompress === "none" ? "selected" : ""}>Original Size</option>
                  <option value="balanced" ${state.batchCompress === "balanced" ? "selected" : ""}>Balanced</option>
                  <option value="small" ${state.batchCompress === "small" ? "selected" : ""}>Compact (720p)</option>
                </select>
              </div>`
            : `<div class="batch-select-single">
                <select id="batchAudioSel" class="select-input" aria-label="Batch audio format">
                  <option value="mp3_320" ${state.batchAudio === "mp3_320" ? "selected" : ""}>MP3 · 320 kbps</option>
                  <option value="mp3_192" ${state.batchAudio === "mp3_192" ? "selected" : ""}>MP3 · 192 kbps</option>
                  <option value="mp3_128" ${state.batchAudio === "mp3_128" ? "selected" : ""}>MP3 · 128 kbps</option>
                  <option value="m4a" ${state.batchAudio === "m4a" ? "selected" : ""}>M4A Original</option>
                </select>
              </div>`
        }
      </div>

      ${state.batchError ? `<div class="inline-alert error" style="margin:0;">${icons.alert}<div class="inline-alert-body">${esc(state.batchError)}</div></div>` : ""}
    </div>

    ${
      state.batchJobs.length
        ? `<div style="margin-top:26px;">
            <div class="section-bar">
              <h3 class="tabular">Queue Progress · ${completedCount}/${state.batchJobs.length} Ready</h3>
              ${
                completedCount > 0 && state.batchId
                  ? `<button type="button" class="btn btn-primary btn-sm" id="downloadBatchZipBtn">${icons.download}<span>Download All ZIP (${completedCount})</span></button>`
                  : ""
              }
            </div>
            <div class="batch-queue">
              ${state.batchJobs
                .map(
                  (j) => `
                  <div class="surface queue-row">
                    <div style="min-width:0;">
                      <div class="queue-title">${esc(j.title || j.url)}</div>
                      <div class="queue-sub">${esc(j.status === "failed" ? (j.error || "Failed") : (j.filename || j.message))}${j.file_size ? ` · ${formatBytes(j.file_size)}` : ""}</div>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;">
                      <span class="status-badge ${esc(j.status)}">${esc(j.stage || j.status)}</span>
                      ${j.status === "completed" && j.download_url ? `<button type="button" class="btn btn-secondary btn-sm" data-batch-save="${esc(j.id)}" aria-label="Download ${esc(j.filename || "file")}">${icons.download}</button>` : ""}
                      ${["queued", "running"].includes(j.status) ? `<button type="button" class="btn btn-ghost btn-sm" data-batch-cancel="${esc(j.id)}">Stop</button>` : ""}
                    </div>
                    <div class="queue-progress">
                      <div class="progress-track">
                        <div class="progress-fill ${j.status === "completed" ? "done" : j.status === "failed" ? "error" : ""}" style="width:${j.status === "completed" ? 100 : Math.max(4, j.progress || 0)}%"></div>
                      </div>
                    </div>
                  </div>`
                )
                .join("")}
            </div>
          </div>`
        : ""
    }
  `;

  document.getElementById("batchTextarea")?.addEventListener("input", (e) => {
    state.batchText = e.target.value;
    const links = extractUrlsClient(state.batchText, state.meta.limits?.max_batch_urls || 20);
    const wrap = document.getElementById("batchDetectedWrap");
    if (wrap) {
      wrap.innerHTML = renderBatchDetectedHtml(links);
      wrap.classList.toggle("hidden", links.length === 0);
    }
    const clearBtn = document.getElementById("clearBatchBtn");
    if (clearBtn) clearBtn.classList.toggle("hidden", !state.batchText.trim());
    const btn = document.getElementById("startBatchBtn");
    if (btn) {
      btn.disabled = links.length === 0 || state.batchSubmitting;
      const span = btn.querySelector("span:last-child");
      if (span) span.textContent = `Start Queue${links.length ? ` (${links.length})` : ""}`;
    }
  });
  document.querySelectorAll("[data-batch-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.batchMode = btn.dataset.batchMode;
      renderBatchView();
    });
  });
  document.getElementById("batchQualitySel")?.addEventListener("change", (e) => (state.batchQuality = e.target.value));
  document.getElementById("batchCompressSel")?.addEventListener("change", (e) => (state.batchCompress = e.target.value));
  document.getElementById("batchAudioSel")?.addEventListener("change", (e) => (state.batchAudio = e.target.value));
  document.getElementById("clearBatchBtn")?.addEventListener("click", () => {
    state.batchText = "";
    state.batchError = "";
    renderBatchView();
  });
  document.getElementById("startBatchBtn")?.addEventListener("click", startBatchHandler);
  document.querySelectorAll("[data-batch-cancel]").forEach((btn) => {
    btn.addEventListener("click", () =>
      cancelJob(btn.dataset.batchCancel).catch((err) => showToast(err.message || "Could not cancel job"))
    );
  });
  document.querySelectorAll("[data-batch-save]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const job = state.batchJobs.find((x) => x.id === btn.dataset.batchSave);
      if (job) saveJobFile(job, btn);
    });
  });
  document.getElementById("downloadBatchZipBtn")?.addEventListener("click", async (e) => {
    if (!state.batchId) return;
    const btn = e.currentTarget;
    const orig = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span><span>Packing 0%</span>`;
    try {
      await downloadInChunks(`/api/batch/${encodeURIComponent(state.batchId)}/chunk`, {
        mime: "application/zip",
        filename: `ClipVault_batch_${state.batchId}.zip`,
        onProgress: (pct) => {
          const span = btn.querySelector("span:last-child");
          if (span) span.textContent = `Saving ${pct}%`;
        },
      });
      showToast("Batch ZIP saved");
    } catch (err) {
      showToast(err.message || "Could not save batch ZIP");
    } finally {
      btn.disabled = false;
      btn.innerHTML = orig;
    }
  });
}

function renderBatchDetectedHtml(urls) {
  return urls
    .map((u) => {
      const p = detectPlatformClient(u);
      return `<span class="batch-pill">${platformIcon(p?.id || "web")}<span>${esc(p?.name || "Link")} · ${esc(u.replace(/^https?:\/\//, "").slice(0, 32))}</span></span>`;
    })
    .join("");
}

async function startBatchHandler() {
  state.batchSubmitting = true;
  state.batchError = "";
  renderBatchView();
  try {
    const res = await startBatchJobs({
      text: state.batchText,
      mode: state.batchMode,
      quality: state.batchQuality,
      audio_format: state.batchAudio,
      compress: state.batchCompress,
    });
    state.batchId = res.batch_id;
    state.batchJobs = res.jobs || [];
    if (state.batchTimer) {
      clearTimeout(state.batchTimer);
      state.batchTimer = null;
    }
    const activeBatchId = state.batchId;
    let consecutiveErrors = 0;

    const pollBatch = async () => {
      if (state.batchId !== activeBatchId) return;
      try {
        const poll = await getBatchStatus(activeBatchId);
        consecutiveErrors = 0;
        if (state.batchId !== activeBatchId) return;
        state.batchJobs = poll.jobs || [];
        const allDone = state.batchJobs.every((j) => ["completed", "failed", "cancelled"].includes(j.status));
        if (allDone) {
          state.batchTimer = null;
          state.batchJobs
            .filter((j) => j.status === "completed")
            .forEach((j) =>
              addHistoryItem({
                url: j.url,
                title: j.title,
                platform: j.platform,
                platform_name: detectPlatformClient(j.url)?.name || j.platform,
                thumbnail: j.thumbnail,
                formatLabel: state.batchMode === "audio" ? "MP3 Batch" : "MP4 Batch",
                mode: state.batchMode,
                fileSize: j.file_size,
              })
            );
          updateLibraryBadge();
          showToast("Batch queue finished");
          if (state.view === "batch") renderBatchView();
          return;
        }
        if (state.view === "batch") renderBatchView();
        state.batchTimer = setTimeout(pollBatch, 1000);
      } catch (err) {
        consecutiveErrors += 1;
        if (state.batchId !== activeBatchId) return;
        if (consecutiveErrors >= 5) {
          state.batchTimer = null;
          state.batchError = err.message || "Lost connection while tracking batch progress.";
          showToast(state.batchError);
          if (state.view === "batch") renderBatchView();
          return;
        }
        state.batchTimer = setTimeout(pollBatch, 1500);
      }
    };

    state.batchTimer = setTimeout(pollBatch, 800);
  } catch (err) {
    state.batchError = err.message || "Batch start failed.";
  } finally {
    state.batchSubmitting = false;
    renderBatchView();
  }
}

/* ==================== LIBRARY VIEW ==================== */

function renderLibraryCardHtml(item, showRemove = true) {
  const thumb = item.thumbnail ? proxyThumbUrl(item.thumbnail) : "";
  const fav = isFavorite(item.url);
  return `
    <article class="surface lib-card">
      <div class="lib-thumb">
        ${thumb ? `<img src="${esc(thumb)}" alt="${esc(item.title)}" loading="lazy" />` : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--ink-tertiary);">${icons.film}</div>`}
      </div>
      <div class="lib-body">
        <h4 class="lib-title">${esc(item.title || item.url)}</h4>
        <div class="lib-meta">
          <span>${esc(item.platform_name || item.platform)}</span>
          ${item.formatLabel ? `<span>· ${esc(item.formatLabel)}</span>` : ""}
          ${item.fileSize ? `<span>· ${formatBytes(item.fileSize)}</span>` : ""}
          <span>· ${formatRelativeDate(item.savedAt)}</span>
        </div>
        <div class="lib-actions">
          <button type="button" class="btn btn-primary btn-sm" data-refetch-url="${esc(item.url)}">${icons.refresh}<span>Open</span></button>
          <button type="button" class="btn btn-ghost btn-sm" data-copy-url="${esc(item.url)}" title="Copy link" aria-label="Copy link">${icons.copy}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-lib-fav="${esc(item.url)}" title="${fav ? "Remove favorite" : "Favorite"}" aria-label="${fav ? "Remove favorite" : "Add to favorites"}">${fav ? icons.starFilled : icons.star}</button>
          ${showRemove ? `<button type="button" class="btn btn-ghost btn-sm" data-lib-del="${esc(item.id)}" data-lib-url="${esc(item.url)}" title="Delete" aria-label="Delete item">${icons.trash}</button>` : ""}
        </div>
      </div>
    </article>
  `;
}

function renderLibraryView() {
  const container = document.getElementById("view-library");
  if (!container) return;

  const settings = getSettings();
  const source = state.libTab === "history" ? getHistory() : getFavorites();
  const platforms = ["all", ...new Set(source.map((x) => x.platform).filter(Boolean))];
  const q = state.libSearch.trim().toLowerCase();
  const filtered = source.filter((item) => {
    const matchPlat = state.libPlatform === "all" || item.platform === state.libPlatform;
    const matchQuery =
      !q ||
      (item.title || "").toLowerCase().includes(q) ||
      (item.uploader || "").toLowerCase().includes(q) ||
      (item.url || "").toLowerCase().includes(q);
    return matchPlat && matchQuery;
  });

  container.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Your Library</h1>
      <p class="page-subtitle">History and Favorites are stored privately in your browser. Export a JSON backup anytime.</p>
    </div>

    <div class="library-toolbar">
      <div class="library-toolbar-head">
        <div class="studio-tabs">
          <button type="button" class="studio-tab ${state.libTab === "history" ? "active" : ""}" data-lib-tab="history">History (${getHistory().length})</button>
          <button type="button" class="studio-tab ${state.libTab === "favorites" ? "active" : ""}" data-lib-tab="favorites">Favorites (${getFavorites().length})</button>
        </div>

        <div class="library-search-row">
          <div class="library-search-wrap">
            <input id="libSearchInput" class="text-input" type="search" placeholder="Search saved links…" value="${esc(state.libSearch)}" />
          </div>
          <button type="button" class="icon-btn" id="libLayoutToggle" title="Toggle grid/list" aria-label="Toggle grid or list view">${settings.libraryLayout === "grid" ? icons.list : icons.grid}</button>
          ${source.length && state.libTab === "history" ? `<button type="button" class="btn btn-danger btn-sm" id="clearHistoryBtn">Clear</button>` : ""}
        </div>
      </div>

      <div class="library-backup-row">
        <button type="button" class="btn btn-secondary btn-sm" id="exportLibBtn">${icons.download}<span>Backup</span></button>
        <button type="button" class="btn btn-secondary btn-sm" id="restoreLibBtn">${icons.upload}<span>Restore</span></button>
      </div>
      <input type="file" id="importLibInput" accept="application/json" hidden />
    </div>

    ${
      platforms.length > 1
        ? `<div class="filter-chips">
            ${platforms
              .map(
                (p) => `<button type="button" class="filter-chip ${state.libPlatform === p ? "active" : ""}" data-lib-platform="${esc(p)}">${p === "all" ? "All Platforms" : esc(p.charAt(0).toUpperCase() + p.slice(1))}</button>`
              )
              .join("")}
          </div>`
        : ""
    }

    ${
      filtered.length
        ? `<div class="library-grid ${settings.libraryLayout === "list" ? "list-mode" : ""}">
            ${filtered.map((item) => renderLibraryCardHtml(item, true)).join("")}
          </div>`
        : `<div class="surface empty-state">
            ${state.libTab === "history" ? icons.clock : icons.star}
            <h3>${q ? "No matching items" : state.libTab === "history" ? "No downloads yet" : "No favorites saved"}</h3>
            <p>${q ? "Try a different search keyword or platform filter." : state.libTab === "history" ? "Saved media links will appear here automatically for quick re-downloading." : "Tap Favorite on any fetched reel or video to bookmark it here."}</p>
            <button type="button" class="btn btn-primary btn-sm" data-nav="download">Fetch a Link</button>
          </div>`
    }
  `;

  document.querySelectorAll("[data-lib-tab]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.libTab = btn.dataset.libTab;
      state.libPlatform = "all";
      renderLibraryView();
    })
  );
  document.querySelectorAll("[data-lib-platform]").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.libPlatform = btn.dataset.libPlatform;
      renderLibraryView();
    })
  );
  document.getElementById("libSearchInput")?.addEventListener("input", (e) => {
    state.libSearch = e.target.value;
    renderLibraryView();
    const el = document.getElementById("libSearchInput");
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  });
  document.getElementById("libLayoutToggle")?.addEventListener("click", () => {
    const next = getSettings().libraryLayout === "grid" ? "list" : "grid";
    updateSettings({ libraryLayout: next });
    renderLibraryView();
  });
  document.getElementById("exportLibBtn")?.addEventListener("click", () => {
    const blob = new Blob([exportLibraryJson()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    triggerFileDownload(url, `clipvault_backup_${new Date().toISOString().slice(0, 10)}.json`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Backup exported");
  });
  document.getElementById("restoreLibBtn")?.addEventListener("click", () => {
    document.getElementById("importLibInput")?.click();
  });
  document.getElementById("importLibInput")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const res = importLibraryJson(txt);
      updateLibraryBadge();
      showToast(`Restored (${res.historyCount} history, ${res.favoritesCount} favs)`);
      renderLibraryView();
    } catch {
      showToast("Invalid backup JSON file");
    }
  });
  document.getElementById("clearHistoryBtn")?.addEventListener("click", () => {
    clearHistory();
    updateLibraryBadge();
    showToast("History cleared");
    renderLibraryView();
  });

  bindLibraryCardActions();
}

function bindLibraryCardActions() {
  document.querySelectorAll("[data-refetch-url]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const url = btn.dataset.refetchUrl;
      switchView("download");
      handleInspect(url);
    })
  );
  document.querySelectorAll("[data-copy-url]").forEach((btn) =>
    btn.addEventListener("click", () => copyText(btn.dataset.copyUrl, "Link copied"))
  );
  document.querySelectorAll("[data-lib-fav]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const url = btn.dataset.libFav;
      const item = [...getHistory(), ...getFavorites()].find((x) => x.url === url);
      if (item) {
        const res = toggleFavorite(item);
        updateLibraryBadge();
        showToast(res.added ? "Added to Favorites" : "Removed from Favorites");
        if (state.view === "library") renderLibraryView();
        if (state.view === "download") renderDownloadView();
      }
    })
  );
  document.querySelectorAll("[data-lib-del]").forEach((btn) =>
    btn.addEventListener("click", () => {
      if (state.libTab === "history") removeHistoryItem(btn.dataset.libDel);
      else removeFavorite(btn.dataset.libUrl);
      updateLibraryBadge();
      showToast("Removed");
      renderLibraryView();
    })
  );
}

/* ==================== PLATFORMS VIEW ==================== */

function renderPlatformsView() {
  const container = document.getElementById("view-platforms");
  if (!container) return;
  const eng = state.meta.engine || {};

  container.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Supported Platforms</h1>
      <p class="page-subtitle">Powered by yt-dlp and ffmpeg. Paste almost any public video, reel, audio, or clip link directly into ClipVault.</p>
    </div>

    <div class="platforms-grid">
      ${state.meta.platforms
        .map(
          (p) => `
          <article class="surface platform-card">
            <div class="platform-card-head">
              <div class="platform-icon-box">${platformIcon(p.id)}</div>
              <h3>${esc(p.name)}</h3>
            </div>
            <div class="platform-types">
              ${(p.types || []).map((t) => `<span class="type-tag">${esc(t)}</span>`).join("")}
            </div>
            <p class="platform-note">${esc(p.note || "")}</p>
            <div class="platform-example">${esc(p.example || "")}</div>
          </article>`
        )
        .join("")}
    </div>

    <div class="surface engine-strip">
      ${
        isStaticHostNoBackend()
          ? `<span><strong>Hosting:</strong> Static UI (GitHub Pages)</span>
             <span><strong>Backend:</strong> Not connected — add your Render/Railway/local URL in <button type="button" class="footer-link" data-nav="about" style="color:var(--accent);font-weight:600;">About → Server Connection</button></span>`
          : `<span><strong>Engine Status:</strong> ${eng.yt_dlp_available === false ? "Unavailable" : "Ready"}</span>
             <span><strong>ffmpeg:</strong> ${eng.ffmpeg_available ? "Available (Merge, MP3, Trim, Compress, GIF)" : "Missing (Direct MP4 only)"}</span>
             <span><strong>Mode:</strong> Public links</span>`
      }
    </div>
  `;
}

/* ==================== ABOUT, CREDITS & SETTINGS VIEW ==================== */

function renderAboutView() {
  const container = document.getElementById("view-about");
  if (!container) return;
  const c = state.meta.credits || DEFAULT_META.credits;
  const settings = getSettings();
  const theme = getTheme();

  const socials = (c.socials || []).filter((s) => safeHref(s.url));
  const donateUrl = c.donate?.url ? safeHref(c.donate.url) : "";
  const websiteUrl = c.website ? safeHref(c.website) : "";

  container.innerHTML = `
    <div class="about-stack">
      <section class="surface about-hero">
        <img class="about-icon" id="aboutAppIcon" src="./assets/icon-512.png" alt="ClipVault app icon" width="82" height="82" />
        <h1>${esc(state.meta.name)}</h1>
        <span class="version-tag">Version ${esc(state.meta.version)}</span>
        <p class="about-tagline">${esc(state.meta.tagline)}</p>
      </section>

      <section class="surface credit-group" aria-label="Creator and contact credits">
        <div class="group-title">Credits & Contact</div>

        <div class="list-row">
          <div class="row-label-wrap">
            <div class="row-icon row-avatar" id="creatorAvatarWrap">
              <img class="creator-avatar" id="creatorAvatarImg" src="./assets/creator.jpg" alt="${esc(c.developer)}" width="36" height="36" />
            </div>
            <div>
              <div class="row-title">Made by ${esc(c.developer)}</div>
              <div class="row-sub">${esc(c.role)} · ${esc(c.origin_badge)}</div>
            </div>
          </div>
        </div>

        ${socials
          .map(
            (s) => `
            <div class="list-row">
              <div class="row-label-wrap">
                <div class="row-icon">${platformIcon(s.id)}</div>
                <div>
                  <div class="row-title">${esc(s.label)}</div>
                  <div class="row-sub">${esc(s.handle || s.url)}</div>
                </div>
              </div>
              <div class="row-actions">
                ${s.handle ? `<button type="button" class="btn btn-ghost btn-sm" data-copy-credit="${esc(s.handle)}" data-copy-label="Handle copied" aria-label="Copy ${esc(s.label)} handle" title="Copy handle">${icons.copy}</button>` : ""}
                <a class="btn btn-secondary btn-sm" href="${esc(safeHref(s.url))}" target="_blank" rel="noopener noreferrer">
                  <span>Open</span>${icons.external}
                </a>
              </div>
            </div>`
          )
          .join("")}

        ${
          c.email && SAFE_EMAIL_RE.test(String(c.email).trim())
            ? `<div class="list-row">
                <div class="row-label-wrap">
                  <div class="row-icon">${icons.mail}</div>
                  <div>
                    <div class="row-title">Contact & Feedback</div>
                    <div class="row-sub">${esc(c.email)}</div>
                  </div>
                </div>
                <div class="row-actions">
                  <button type="button" class="btn btn-ghost btn-sm" data-copy-credit="${esc(c.email)}" data-copy-label="Email copied" aria-label="Copy email address" title="Copy email">${icons.copy}</button>
                  <a class="btn btn-secondary btn-sm" href="mailto:${esc(encodeURIComponent(String(c.email).trim()).replace(/%40/g, "@"))}"><span>Email</span></a>
                </div>
              </div>`
            : ""
        }

        ${
          websiteUrl
            ? `<div class="list-row">
                <div class="row-label-wrap">
                  <div class="row-icon">${icons.globe}</div>
                  <div>
                    <div class="row-title">Website</div>
                    <div class="row-sub">${esc(websiteUrl)}</div>
                  </div>
                </div>
                <div class="row-actions">
                  <a class="btn btn-secondary btn-sm" href="${esc(websiteUrl)}" target="_blank" rel="noopener noreferrer"><span>Visit</span>${icons.external}</a>
                </div>
              </div>`
            : ""
        }

        ${
          c.donate?.upi_id || donateUrl
            ? `<div class="list-row">
                <div class="row-label-wrap">
                  <div class="row-icon">${icons.heart}</div>
                  <div>
                    <div class="row-title">${esc(c.donate.label || "Support ClipVault")}</div>
                    <div class="row-sub">${c.donate.upi_id ? `UPI · ${esc(c.donate.upi_id)}` : "Help keep development going"}</div>
                  </div>
                </div>
                <div class="row-actions">
                  ${
                    c.donate.upi_id
                      ? `<button type="button" class="btn btn-primary btn-sm" data-open-donate="true">${icons.heart}<span>Donate</span></button>`
                      : `<a class="btn btn-primary btn-sm" href="${esc(donateUrl)}" target="_blank" rel="noopener noreferrer"><span>Support</span></a>`
                  }
                </div>
              </div>`
            : ""
        }
      </section>

      <section class="surface credit-group" aria-label="Backend server connection">
        <details class="legal-item">
          <summary><span class="live-status-summary"><span class="live-status-dot" aria-hidden="true"></span><span>Server Status • Connected</span></span></summary>
          <div class="legal-body" style="display:flex;flex-direction:column;gap:10px;">
            <div>Using live Cloud Run backend (<code>${esc(getApiBase() || window.location.origin)}</code>). Optional override for a custom self-hosted server:</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <input id="apiBaseInput" class="text-input" type="url" placeholder="https://your-custom-server.example.com" value="${esc(getApiBase())}" style="flex:1;min-width:200px;" />
              <button type="button" class="btn btn-primary btn-sm" id="saveApiBaseBtn">Save &amp; Test</button>
              <button type="button" class="btn btn-secondary btn-sm" id="resetApiBaseBtn">Use Default</button>
            </div>
          </div>
        </details>
      </section>

      <section class="surface credit-group" aria-label="App preferences">
        <div class="group-title">Preferences</div>

        <div class="list-row">
          <div>
            <div class="row-title">Appearance</div>
            <div class="row-sub">Match device theme or lock Light / Dark</div>
          </div>
          <div class="mini-seg">
            ${[["system", "System"], ["light", "Light"], ["dark", "Dark"]]
              .map(([k, l]) => `<button type="button" class="${theme === k ? "active" : ""}" data-theme-pref="${k}">${l}</button>`)
              .join("")}
          </div>
        </div>

        <div class="list-row">
          <div>
            <div class="row-title">Default Format</div>
            <div class="row-sub">Pre-selected tab after fetching a link</div>
          </div>
          <div class="mini-seg">
            <button type="button" class="${settings.defaultMode === "video" ? "active" : ""}" data-def-mode="video">Video</button>
            <button type="button" class="${settings.defaultMode === "audio" ? "active" : ""}" data-def-mode="audio">Audio</button>
          </div>
        </div>

        <div class="list-row">
          <div>
            <div class="row-title">Default Quality</div>
            <div class="row-sub">Preferred video resolution when available</div>
          </div>
          <select id="defQualitySelect" class="select-input" style="width:auto;">
            <option value="best" ${settings.defaultQuality === "best" ? "selected" : ""}>Best Available</option>
            <option value="1080" ${settings.defaultQuality === "1080" ? "selected" : ""}>1080p Full HD</option>
            <option value="720" ${settings.defaultQuality === "720" ? "selected" : ""}>720p HD</option>
            <option value="480" ${settings.defaultQuality === "480" ? "selected" : ""}>480p SD</option>
          </select>
        </div>

        <div class="list-row">
          <div>
            <div class="row-title">Save to History</div>
            <div class="row-sub">Keep downloaded links in your browser Library</div>
          </div>
          <label class="ios-switch">
            <input type="checkbox" id="autoHistoryToggle" ${settings.autoSaveHistory ? "checked" : ""} />
            <span class="ios-slider"></span>
          </label>
        </div>

        <div class="list-row">
          <div>
            <div class="row-title">Auto-start File Save</div>
            <div class="row-sub">Trigger browser download as soon as processing finishes</div>
          </div>
          <label class="ios-switch">
            <input type="checkbox" id="autoDlToggle" ${settings.autoDownloadFile ? "checked" : ""} />
            <span class="ios-slider"></span>
          </label>
        </div>

        <div class="list-row">
          <div>
            <div class="row-title">Local Library Data</div>
            <div class="row-sub">${getHistory().length} history items · ${getFavorites().length} favorites</div>
          </div>
          <button type="button" class="btn btn-danger btn-sm" id="wipeLocalBtn">Clear All</button>
        </div>
      </section>

      <section class="surface credit-group" aria-label="Legal and open source notices">
        <div class="group-title">Legal & Transparency</div>

        <details class="legal-item" ${state.openLegal === "disclaimer" ? "open" : ""}>
          <summary>Disclaimer & Copyright Notice</summary>
          <div class="legal-body">
            ClipVault is a utility for saving publicly available media that you own, have permission to archive, or are legally permitted to download for personal offline use. ClipVault does not host copyrighted media, does not bypass DRM protections, and is not affiliated with Instagram, Meta, YouTube, Google, X Corp., Snap Inc., TikTok, or any third-party platform. Always respect creators' rights and each platform's terms of service.
          </div>
        </details>

        <details class="legal-item" ${state.openLegal === "privacy" ? "open" : ""}>
          <summary>Privacy Policy</summary>
          <div class="legal-body">
            ClipVault requires no account and collects no analytics or tracking cookies. Your download History, Favorites, and theme preferences live exclusively in your browser's local storage. Temporary media files processed on the server are automatically deleted shortly after download (within 30 minutes).
          </div>
        </details>

        <details class="legal-item" ${state.openLegal === "terms" ? "open" : ""}>
          <summary>Terms of Use</summary>
          <div class="legal-body">
            By using ClipVault, you agree that you are solely responsible for the links you submit and how you use downloaded files. Automated abuse, scraping private accounts, or redistributing copyrighted content without authorization is strictly discouraged.
          </div>
        </details>

        <details class="legal-item">
          <summary>Open-Source Acknowledgements</summary>
          <div class="legal-body">
            Built with <strong>FastAPI</strong>, <strong>yt-dlp</strong>, <strong>ffmpeg</strong>, <strong>Pillow</strong>, <strong>httpx</strong>, and the <strong>Inter</strong> typeface. Social icons are clean minimalist vector representations.
          </div>
        </details>
      </section>

      <p style="text-align:center;font-size:12.5px;color:var(--ink-tertiary);margin:6px 0 0;">
        ${esc(c.copyright)}
      </p>
    </div>
  `;

  state.openLegal = null;

  document.getElementById("aboutAppIcon")?.addEventListener("error", (e) => {
    const img = e.currentTarget;
    if (img && !img.dataset.fallbackApplied) {
      img.dataset.fallbackApplied = "1";
      img.src = "./assets/icon-192.png";
    }
  });

  document.getElementById("creatorAvatarImg")?.addEventListener("error", () => {
    const wrap = document.getElementById("creatorAvatarWrap");
    if (wrap) {
      wrap.classList.remove("row-avatar");
      wrap.innerHTML = icons.user;
    }
  });

  document.querySelectorAll("[data-copy-credit]").forEach((btn) =>
    btn.addEventListener("click", () => copyText(btn.dataset.copyCredit, btn.dataset.copyLabel || "Copied"))
  );
  document.getElementById("saveApiBaseBtn")?.addEventListener("click", async () => {
    const val = (document.getElementById("apiBaseInput")?.value || "").trim();
    if (!val) {
      showToast("Enter your backend URL first");
      return;
    }
    try {
      showToast("Testing server…");
      await testBackendConnection(val);
      setApiBase(val);
      const meta = await fetchMeta();
      state.meta = meta;
      applyFooterMeta();
      showToast("Connected to ClipVault backend!");
      renderAboutView();
    } catch (err) {
      showToast(err.message || "Could not connect to server");
    }
  });
  document.getElementById("resetApiBaseBtn")?.addEventListener("click", () => {
    setApiBase("");
    showToast("Backend URL reset");
    renderAboutView();
  });
  document.querySelectorAll("[data-theme-pref]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const pref = btn.dataset.themePref;
      setTheme(pref);
      applyTheme(pref);
      updateThemeButton();
      renderAboutView();
    })
  );
  document.querySelectorAll("[data-def-mode]").forEach((btn) =>
    btn.addEventListener("click", () => {
      updateSettings({ defaultMode: btn.dataset.defMode });
      renderAboutView();
    })
  );
  document.getElementById("defQualitySelect")?.addEventListener("change", (e) => {
    updateSettings({ defaultQuality: e.target.value });
    showToast("Default quality updated");
  });
  document.getElementById("autoHistoryToggle")?.addEventListener("change", (e) => {
    updateSettings({ autoSaveHistory: e.target.checked });
  });
  document.getElementById("autoDlToggle")?.addEventListener("change", (e) => {
    updateSettings({ autoDownloadFile: e.target.checked });
  });
  document.getElementById("wipeLocalBtn")?.addEventListener("click", () => {
    clearAllLocalData();
    updateLibraryBadge();
    showToast("Local library cleared");
    renderAboutView();
  });
}

/* ==================== DONATE (UPI) MODAL ==================== */

function getEffectiveDonateAmount() {
  if (state.donateCustom !== "") {
    const n = Number(state.donateCustom);
    return Number.isFinite(n) && n >= 1 && n <= 100000 ? n : null;
  }
  return state.donateAmount && state.donateAmount >= 1 ? state.donateAmount : null;
}

function buildUpiLink(upiId, payeeName, amount, note) {
  const cleanUpi = String(upiId || "").trim();
  if (!SAFE_UPI_RE.test(cleanUpi)) return "";
  const cleanNote = (note || "Support ClipVault").trim().slice(0, 50);
  const parts = [
    `pa=${encodeURIComponent(cleanUpi).replace(/%40/g, "@")}`,
    `pn=${encodeURIComponent(String(payeeName).trim())}`,
    "cu=INR",
    `tn=${encodeURIComponent(cleanNote)}`,
  ];
  if (amount != null && Number.isFinite(amount) && amount >= 1) {
    parts.push(`am=${Number.isInteger(amount) ? amount : amount.toFixed(2)}`);
  }
  return `upi://pay?${parts.join("&")}`;
}

function buildQrUrl(amount, note) {
  const params = new URLSearchParams();
  if (amount != null && Number.isFinite(amount) && amount >= 1) {
    params.set("am", Number.isInteger(amount) ? String(amount) : amount.toFixed(2));
  }
  params.set("tn", (note || "Support ClipVault").trim().slice(0, 50));
  return `/api/upi-qr?${params.toString()}`;
}

function openDonateModal() {
  const donate = state.meta.credits?.donate;
  if (!donate?.upi_id || !SAFE_UPI_RE.test(String(donate.upi_id).trim())) return;
  if (!state.donateNote) state.donateNote = donate.default_note || "Support ClipVault";
  state.donateOpen = true;
  renderDonateModal();
}

function closeDonateModal() {
  state.donateOpen = false;
  const root = document.getElementById("donateModalRoot");
  if (root) root.innerHTML = "";
  if (window.location.hash === "#donate") {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
}

let qrRequestSeq = 0;
let qrDebounceTimer = null;

function staticPresetQrPath(amount) {
  const presets = [20, 50, 100, 250, 500];
  if (amount != null && presets.includes(Number(amount))) {
    return `./assets/qr/qr-${Number(amount)}.png`;
  }
  return "./assets/qr/qr-any.png";
}

async function loadDonateQrLive(amount, note) {
  const reqId = ++qrRequestSeq;
  const img = document.getElementById("donateQrImg");
  const placeholder = document.getElementById("donateQrPlaceholder");
  const fallbackSrc = staticPresetQrPath(amount);
  const showFallback = () => {
    if (!img) return;
    img.src = fallbackSrc;
    img.classList.remove("hidden");
    if (placeholder) placeholder.classList.add("hidden");
  };
  if (isStaticHostNoBackend()) {
    showFallback();
    return;
  }
  try {
    const res = await fetchDonateQr(amount, note);
    if (reqId !== qrRequestSeq) return;
    if (img && res?.image) {
      img.src = res.image;
      img.classList.remove("hidden");
      if (placeholder) placeholder.classList.add("hidden");
    } else {
      showFallback();
    }
  } catch {
    if (reqId !== qrRequestSeq) return;
    showFallback();
  }
}

function updateDonateModalLive() {
  const donate = state.meta.credits?.donate;
  if (!donate?.upi_id || !state.donateOpen) return;
  const amt = getEffectiveDonateAmount();
  const upiUri = buildUpiLink(donate.upi_id, donate.payee_name || state.meta.credits.developer, amt, state.donateNote);
  if (!upiUri) return;
  const payBtn = document.getElementById("donatePayNowBtn");
  if (payBtn) {
    payBtn.href = upiUri;
    const label = payBtn.querySelector("span:last-child");
    if (label) label.textContent = amt ? `Open UPI App · ₹${amt}` : "Open UPI App (Any Amount)";
  }
  const copyLinkBtn = document.getElementById("copyUpiLinkBtn");
  if (copyLinkBtn) copyLinkBtn.dataset.upiLink = upiUri;
  if (qrDebounceTimer) clearTimeout(qrDebounceTimer);
  qrDebounceTimer = setTimeout(() => loadDonateQrLive(amt, state.donateNote), 180);
}

function renderDonateModal() {
  const root = document.getElementById("donateModalRoot");
  const donate = state.meta.credits?.donate;
  if (!root || !state.donateOpen || !donate?.upi_id || !SAFE_UPI_RE.test(String(donate.upi_id).trim())) {
    if (root) root.innerHTML = "";
    return;
  }

  const presets = Array.isArray(donate.presets) && donate.presets.length ? donate.presets : [20, 50, 100, 250, 500];
  const amt = getEffectiveDonateAmount();
  const payee = donate.payee_name || state.meta.credits?.developer || "Naeem Akhtar";
  const upiUri = buildUpiLink(donate.upi_id, payee, amt, state.donateNote);

  root.innerHTML = `
    <div class="modal-backdrop" id="donateBackdrop" role="dialog" aria-modal="true" aria-labelledby="donateModalTitle">
      <div class="modal-sheet">
        <div class="modal-head">
          <div class="modal-title-wrap">
            <div class="modal-heart">${icons.heart}</div>
            <div>
              <h2 id="donateModalTitle">Support ${esc(state.meta.name)}</h2>
              <p>Direct UPI to ${esc(payee)}</p>
            </div>
          </div>
          <button type="button" class="icon-btn" id="closeDonateBtn" aria-label="Close donate sheet">${icons.x}</button>
        </div>

        <div>
          <div class="field-label" style="margin-bottom:8px;">Choose an amount (INR)</div>
          <div class="amount-grid">
            ${presets
              .map(
                (val) => `
                <button type="button" class="amount-pill ${state.donateCustom === "" && state.donateAmount === val ? "active" : ""}" data-donate-amt="${val}">
                  ₹${val}
                </button>`
              )
              .join("")}
            <button type="button" class="amount-pill ${state.donateCustom === "" && state.donateAmount === null ? "active" : ""}" data-donate-amt="any">
              Any
            </button>
          </div>
        </div>

        <div class="donate-fields">
          <div class="input-box">
            <label for="donateCustomInput">Custom amount (₹)</label>
            <input id="donateCustomInput" class="text-input tabular" type="number" min="1" max="100000" step="1" placeholder="e.g. 150" value="${esc(state.donateCustom)}" />
          </div>
          <div class="input-box">
            <label for="donateNoteInput">Note (optional)</label>
            <input id="donateNoteInput" class="text-input" type="text" maxlength="50" placeholder="Support ClipVault" value="${esc(state.donateNote)}" />
          </div>
        </div>

        <div class="qr-card">
          <div class="qr-frame">
            <img id="donateQrImg" class="hidden" alt="UPI payment QR code for ${esc(donate.upi_id)}" width="148" height="148" />
            <span id="donateQrPlaceholder">Generating QR…</span>
          </div>
          <div class="upi-id-row">
            <span>${esc(donate.upi_id)}</span>
            <button type="button" class="btn btn-ghost btn-sm" id="copyUpiIdBtn" aria-label="Copy UPI ID">${icons.copy}<span>Copy ID</span></button>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <a class="btn btn-primary btn-lg btn-block" id="donatePayNowBtn" href="${esc(upiUri)}">
            ${icons.heart}<span>${amt ? `Open UPI App · ₹${amt}` : "Open UPI App (Any Amount)"}</span>
          </a>
          <button type="button" class="btn btn-secondary btn-block" id="copyUpiLinkBtn" data-upi-link="${esc(upiUri)}">
            ${icons.link}<span>Copy Direct UPI Link</span>
          </button>
        </div>

        <p class="upi-apps-note">
          On mobile, tap <strong>Open UPI App</strong> to launch Google Pay, PhonePe, Paytm, BHIM, or Kotak directly. On desktop, scan the QR code with any UPI app.
        </p>
      </div>
    </div>
  `;

  loadDonateQrLive(amt, state.donateNote);

  document.getElementById("closeDonateBtn")?.addEventListener("click", closeDonateModal);
  document.getElementById("donateBackdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "donateBackdrop") closeDonateModal();
  });
  document.querySelectorAll("[data-donate-amt]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const val = btn.dataset.donateAmt;
      state.donateCustom = "";
      state.donateAmount = val === "any" ? null : Number(val);
      renderDonateModal();
    })
  );
  document.getElementById("donateCustomInput")?.addEventListener("input", (e) => {
    state.donateCustom = e.target.value.trim();
    if (state.donateCustom !== "") {
      document.querySelectorAll("[data-donate-amt]").forEach((b) => b.classList.remove("active"));
    }
    updateDonateModalLive();
  });
  document.getElementById("donateNoteInput")?.addEventListener("input", (e) => {
    state.donateNote = e.target.value;
    updateDonateModalLive();
  });
  document.getElementById("copyUpiIdBtn")?.addEventListener("click", () => copyText(donate.upi_id, "UPI ID copied"));
  document.getElementById("copyUpiLinkBtn")?.addEventListener("click", (e) => {
    const link = e.currentTarget.dataset.upiLink || upiUri;
    copyText(link, "Direct UPI link copied");
  });
}

/* ==================== BOOTSTRAP ==================== */

function initGlobalListeners() {
  document.addEventListener("click", (e) => {
    const donateTrigger = e.target.closest("[data-open-donate]");
    if (donateTrigger) {
      e.preventDefault();
      openDonateModal();
      return;
    }
    const navTrigger = e.target.closest("[data-nav]");
    if (navTrigger) {
      e.preventDefault();
      switchView(navTrigger.dataset.nav, { openLegal: navTrigger.dataset.openLegal || null });
    }
  });

  document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
    const currentlyDark = document.documentElement.getAttribute("data-theme") === "dark";
    const next = currentlyDark ? "light" : "dark";
    setTheme(next);
    applyTheme(next);
    updateThemeButton();
    if (state.view === "about") renderAboutView();
  });

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (getTheme() === "system") {
      applyTheme("system");
      updateThemeButton();
    }
  });

  window.addEventListener("hashchange", () => {
    if (window.location.hash === "#donate") openDonateModal();
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.donateOpen) {
      closeDonateModal();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      switchView("download");
      setTimeout(() => document.getElementById("urlInput")?.focus(), 40);
    }
  });

  // PWA install prompt
  const installIcon = document.getElementById("installBtnIcon");
  if (installIcon) installIcon.innerHTML = icons.download;

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredInstall = e;
    document.getElementById("installPwaBtn")?.classList.remove("hidden");
  });
  document.getElementById("installPwaBtn")?.addEventListener("click", async () => {
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    await state.deferredInstall.userChoice;
    state.deferredInstall = null;
    document.getElementById("installPwaBtn")?.classList.add("hidden");
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

async function boot() {
  applyTheme(getTheme());
  updateThemeButton();
  updateLibraryBadge();
  applyFooterMeta();
  initGlobalListeners();
  renderMobileNav();
  renderDownloadView();

  try {
    const meta = await fetchMeta();
    state.meta = meta;
    applyFooterMeta();
    if (state.view === "platforms") renderPlatformsView();
    if (state.view === "about") renderAboutView();
  } catch {
    // Keep graceful fallback defaults
  }

  if (window.location.hash === "#donate") {
    openDonateModal();
  }
}

boot();

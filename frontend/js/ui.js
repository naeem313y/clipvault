// Shared UI helpers: XSS escaping, formatters, URL extraction, toasts, clipboard, theme

export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeHref(url) {
  if (!url) return "";
  const trimmed = String(url).trim();
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
  return "";
}

export function extractUrlsClient(text, limit = 20) {
  if (!text) return [];
  const matches = text.match(/https?:\/\/[^\s<>"'\]\)]+/gi) || [];
  const seen = new Set();
  const out = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)]+$/, "");
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function detectPlatformClient(url) {
  if (!url) return null;
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  const rules = [
    ["instagram", "Instagram", ["instagram.com", "instagr.am", "ddinstagram.com"]],
    ["youtube", "YouTube", ["youtube.com", "youtu.be", "music.youtube.com"]],
    ["facebook", "Facebook", ["facebook.com", "fb.watch", "fb.com", "m.facebook.com"]],
    ["x", "X (Twitter)", ["x.com", "twitter.com", "fxtwitter.com", "vxtwitter.com", "t.co"]],
    ["snapchat", "Snapchat", ["snapchat.com", "story.snapchat.com", "t.snapchat.com"]],
    ["tiktok", "TikTok", ["tiktok.com", "vm.tiktok.com", "vt.tiktok.com"]],
    ["pinterest", "Pinterest", ["pinterest.com", "pin.it"]],
    ["reddit", "Reddit", ["reddit.com", "redd.it", "v.redd.it"]],
    ["threads", "Threads", ["threads.net", "threads.com"]],
    ["twitch", "Twitch", ["twitch.tv", "clips.twitch.tv"]],
    ["linkedin", "LinkedIn", ["linkedin.com", "lnkd.in"]],
  ];
  for (const [id, name, domains] of rules) {
    if (domains.some((d) => host === d || host.endsWith("." + d))) {
      return { id, name };
    }
  }
  return { id: "web", name: host };
}

export function formatBytes(bytes) {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function formatSpeed(bytesPerSec) {
  if (!bytesPerSec || bytesPerSec <= 0) return "";
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatDuration(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds)) || Number(seconds) <= 0) return "";
  const s = Math.round(Number(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatCompactNumber(num) {
  if (num == null || !Number.isFinite(Number(num))) return "";
  const n = Number(num);
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(Math.round(n));
}

export function formatUploadDate(yyyymmdd) {
  if (!yyyymmdd || String(yyyymmdd).length !== 8) return "";
  const s = String(yyyymmdd);
  const d = new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function formatRelativeDate(iso) {
  if (!iso) return "";
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function showToast(message) {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(-6px)";
    el.style.transition = "opacity 180ms, transform 180ms";
    setTimeout(() => el.remove(), 200);
  }, 2400);
}

export async function copyText(text, label = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      showToast(label);
      return true;
    } catch {
      showToast("Could not copy to clipboard");
      return false;
    }
  }
}

export function applyTheme(themePref) {
  const isDark =
    themePref === "dark" ||
    (themePref === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
  const meta = document.getElementById("metaThemeColor");
  if (meta) meta.setAttribute("content", isDark ? "#0A0A0C" : "#F5F5F7");
  return isDark;
}

export function triggerFileDownload(url, filename) {
  const a = document.createElement("a");
  a.href = url;
  if (filename) a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

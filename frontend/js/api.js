// ClipVault API Client with configurable backend URL, resilient JSON polling, and chunked downloads

const API_BASE_KEY = "clipvault_api_base";
const DEFAULT_CLOUD_API_BASE = "https://clipvault-605887427142.asia-east1.run.app";

export function getApiBase() {
  try {
    const saved = (localStorage.getItem(API_BASE_KEY) || "").trim().replace(/\/+$/, "");
    if (saved) return saved;
  } catch {
    // Ignore storage errors
  }
  return isStaticHost() ? DEFAULT_CLOUD_API_BASE : "";
}

export function setApiBase(url) {
  const cleaned = String(url || "").trim().replace(/\/+$/, "");
  if (cleaned && !/^https?:\/\//i.test(cleaned)) {
    throw new Error("Server URL must start with https:// or http://");
  }
  try {
    if (cleaned) localStorage.setItem(API_BASE_KEY, cleaned);
    else localStorage.removeItem(API_BASE_KEY);
  } catch {
    // Ignore storage errors
  }
  return cleaned;
}

export function isStaticHost() {
  const host = (window.location.hostname || "").toLowerCase();
  return host.endsWith(".github.io") || host.endsWith(".pages.dev") || host.endsWith(".netlify.app");
}

export function isStaticHostNoBackend() {
  return isStaticHost() && !getApiBase();
}

export function apiUrl(path) {
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  const base = getApiBase();
  const rel = path.startsWith("/") ? path : `/${path}`;
  return base ? `${base}${rel}` : rel;
}

function hydrateJob(job) {
  if (!job || typeof job !== "object") return job;
  if (job.download_url) {
    return { ...job, download_url: apiUrl(job.download_url) };
  }
  return job;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new Error("Request timed out. Please try again.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function requestJson(path, options = {}) {
  if (isStaticHostNoBackend()) {
    throw new Error("Connect a ClipVault backend URL in About → Server Connection to enable downloads.");
  }
  const resp = await fetchWithTimeout(
    apiUrl(path),
    {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    },
    45000
  );
  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  if (!resp.ok) {
    const msg = (data && (data.detail || data.message)) || `Request failed (${resp.status})`;
    throw new Error(msg);
  }
  return data;
}

export function proxyThumbUrl(rawUrl) {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return "";
  if (isStaticHostNoBackend()) return rawUrl;
  return apiUrl(`/api/thumb?url=${encodeURIComponent(rawUrl)}`);
}

export async function testBackendConnection(candidateUrl) {
  const base = String(candidateUrl || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) {
    throw new Error("Enter a valid http:// or https:// server URL.");
  }
  const resp = await fetchWithTimeout(`${base}/api/health`, { cache: "no-store" }, 15000);
  if (!resp.ok) throw new Error(`Server returned HTTP ${resp.status}`);
  const data = await resp.json();
  if (!data || data.status !== "ok") throw new Error("URL did not return a valid ClipVault health response.");
  return data;
}

export async function fetchMeta() {
  return requestJson("/api/meta");
}

export async function fetchDonateQr(amount, note) {
  const params = new URLSearchParams();
  if (amount != null && Number.isFinite(amount) && amount >= 1) {
    params.set("am", Number.isInteger(amount) ? String(amount) : amount.toFixed(2));
  }
  params.set("tn", (note || "Support ClipVault").trim().slice(0, 50));
  return requestJson(`/api/donate-qr?${params.toString()}`);
}

export async function inspectMedia(url) {
  return requestJson("/api/inspect", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
}

export async function startDownloadJob(payload) {
  return hydrateJob(
    await requestJson("/api/download", {
      method: "POST",
      body: JSON.stringify(payload),
    })
  );
}

export async function startBatchJobs(payload) {
  const res = await requestJson("/api/batch", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return { ...res, jobs: (res.jobs || []).map(hydrateJob) };
}

export async function getJobStatus(jobId) {
  return hydrateJob(await requestJson(`/api/jobs/${encodeURIComponent(jobId)}`));
}

export async function cancelJob(jobId) {
  return hydrateJob(
    await requestJson(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST",
    })
  );
}

export async function getBatchStatus(batchId) {
  const res = await requestJson(`/api/batch/${encodeURIComponent(batchId)}`);
  return { ...res, jobs: (res.jobs || []).map(hydrateJob) };
}

export function subscribeJobEvents(jobId, onUpdate, onError) {
  let stopped = false;
  let timer = null;
  let consecutiveErrors = 0;

  const stop = () => {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const poll = async () => {
    if (stopped) return;
    try {
      const data = await getJobStatus(jobId);
      consecutiveErrors = 0;
      if (stopped) return;
      onUpdate(data);
      if (["completed", "failed", "cancelled"].includes(data.status)) {
        stop();
        return;
      }
      timer = setTimeout(poll, 550);
    } catch (err) {
      consecutiveErrors += 1;
      if (stopped) return;
      if (consecutiveErrors >= 5) {
        stop();
        if (onError) onError(err);
        return;
      }
      timer = setTimeout(poll, 900);
    }
  };

  timer = setTimeout(poll, 250);
  return stop;
}

export async function downloadInChunks(chunkBaseUrl, { mime, filename, onProgress } = {}) {
  const CHUNK_SIZE = 2_500_000; // ~2.4 MB — safely below 4 MB proxy caps
  const MAX_CHUNKS = 200; // Safety ceiling (~500 MB)
  const resolvedBase = apiUrl(chunkBaseUrl);
  const parts = [];
  let offset = 0;
  let totalSize = 0;
  let resolvedName = filename || "clipvault_download";

  let completed = false;
  for (let i = 0; i < MAX_CHUNKS; i += 1) {
    const sep = resolvedBase.includes("?") ? "&" : "?";
    const resp = await fetchWithTimeout(
      `${resolvedBase}${sep}offset=${offset}&length=${CHUNK_SIZE}`,
      { cache: "no-store" },
      60000
    );
    if (!resp.ok) {
      throw new Error(`Chunk download failed (${resp.status})`);
    }
    const totalHdr = Number(resp.headers.get("X-Total-Size") || "0");
    if (totalHdr > 0) totalSize = totalHdr;
    const nameHdr = resp.headers.get("X-Filename");
    if (nameHdr && !filename) {
      try {
        resolvedName = decodeURIComponent(nameHdr);
      } catch {
        // Keep default name
      }
    }
    const buf = await resp.arrayBuffer();
    if (buf.byteLength === 0) {
      completed = true;
      break;
    }
    parts.push(buf);
    const nextOffset = Number(resp.headers.get("X-Next-Offset") || String(offset + buf.byteLength));
    offset = nextOffset;
    if (onProgress && totalSize > 0) {
      onProgress(Math.min(100, Math.round((offset / totalSize) * 100)));
    }
    const hasMore = resp.headers.get("X-Has-More") === "true";
    if (!hasMore || (totalSize > 0 && offset >= totalSize)) {
      completed = true;
      break;
    }
  }

  if (!completed) {
    throw new Error("File exceeds the browser chunk-save limit (~500 MB). Try a lower resolution or direct link.");
  }

  const blob = new Blob(parts, { type: mime || "application/octet-stream" });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = resolvedName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
}

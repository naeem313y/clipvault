// ClipVault API Client with resilient JSON polling and safe proxy URL helper

async function requestJson(url, options = {}) {
  const resp = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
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
  return `/api/thumb?url=${encodeURIComponent(rawUrl)}`;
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
  return requestJson("/api/download", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function startBatchJobs(payload) {
  return requestJson("/api/batch", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function getJobStatus(jobId) {
  return requestJson(`/api/jobs/${encodeURIComponent(jobId)}`);
}

export async function cancelJob(jobId) {
  return requestJson(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: "POST",
  });
}

export async function getBatchStatus(batchId) {
  return requestJson(`/api/batch/${encodeURIComponent(batchId)}`);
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
  const parts = [];
  let offset = 0;
  let totalSize = 0;
  let resolvedName = filename || "clipvault_download";

  for (let i = 0; i < MAX_CHUNKS; i += 1) {
    const sep = chunkBaseUrl.includes("?") ? "&" : "?";
    const resp = await fetch(`${chunkBaseUrl}${sep}offset=${offset}&length=${CHUNK_SIZE}`, {
      cache: "no-store",
    });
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
    if (buf.byteLength === 0) break;
    parts.push(buf);
    const nextOffset = Number(resp.headers.get("X-Next-Offset") || String(offset + buf.byteLength));
    offset = nextOffset;
    if (onProgress && totalSize > 0) {
      onProgress(Math.min(100, Math.round((offset / totalSize) * 100)));
    }
    const hasMore = resp.headers.get("X-Has-More") === "true";
    if (!hasMore || (totalSize > 0 && offset >= totalSize)) break;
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

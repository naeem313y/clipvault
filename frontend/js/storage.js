// Local browser storage for Library (History & Favorites) and Settings

const HISTORY_KEY = "clipvault_history_v1";
const FAVORITES_KEY = "clipvault_favorites_v1";
const SETTINGS_KEY = "clipvault_settings_v1";
const THEME_KEY = "clipvault_theme";

const DEFAULT_SETTINGS = {
  theme: "system", // system | light | dark
  defaultMode: "video", // video | audio
  defaultQuality: "best", // best | 1080 | 720 | 480
  autoSaveHistory: true,
  autoDownloadFile: true,
  libraryLayout: "grid", // grid | list
};

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getTheme() {
  return localStorage.getItem(THEME_KEY) || "system";
}

export function setTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
  const s = getSettings();
  s.theme = theme;
  writeJson(SETTINGS_KEY, s);
}

export function getSettings() {
  return { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_KEY, {}) };
}

export function updateSettings(patch) {
  const next = { ...getSettings(), ...patch };
  writeJson(SETTINGS_KEY, next);
  if (patch.theme) localStorage.setItem(THEME_KEY, patch.theme);
  return next;
}

export function getHistory() {
  const list = readJson(HISTORY_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function addHistoryItem(item) {
  const settings = getSettings();
  if (!settings.autoSaveHistory) return getHistory();
  const list = getHistory().filter((x) => !(x.url === item.url && x.formatLabel === item.formatLabel));
  const entry = {
    id: item.id || `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    url: item.url,
    title: item.title || "Saved media",
    uploader: item.uploader || "",
    platform: item.platform || "web",
    platform_name: item.platform_name || "Web",
    thumbnail: item.thumbnail || "",
    description: (item.description || "").slice(0, 600),
    formatLabel: item.formatLabel || "MP4",
    mode: item.mode || "video",
    fileSize: item.fileSize || null,
    savedAt: new Date().toISOString(),
  };
  const next = [entry, ...list].slice(0, 150);
  writeJson(HISTORY_KEY, next);
  return next;
}

export function removeHistoryItem(id) {
  const next = getHistory().filter((x) => x.id !== id);
  writeJson(HISTORY_KEY, next);
  return next;
}

export function clearHistory() {
  writeJson(HISTORY_KEY, []);
  return [];
}

export function getFavorites() {
  const list = readJson(FAVORITES_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function isFavorite(url) {
  return getFavorites().some((x) => x.url === url);
}

export function toggleFavorite(item) {
  const list = getFavorites();
  const exists = list.some((x) => x.url === item.url);
  let next;
  if (exists) {
    next = list.filter((x) => x.url !== item.url);
  } else {
    next = [
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        url: item.url,
        title: item.title || "Saved link",
        uploader: item.uploader || "",
        platform: item.platform || "web",
        platform_name: item.platform_name || "Web",
        thumbnail: item.thumbnail || "",
        description: (item.description || "").slice(0, 600),
        mode: item.mode || "video",
        savedAt: new Date().toISOString(),
      },
      ...list,
    ].slice(0, 200);
  }
  writeJson(FAVORITES_KEY, next);
  return { added: !exists, favorites: next };
}

export function removeFavorite(url) {
  const next = getFavorites().filter((x) => x.url !== url);
  writeJson(FAVORITES_KEY, next);
  return next;
}

export function exportLibraryJson() {
  return JSON.stringify(
    {
      app: "ClipVault",
      exportedAt: new Date().toISOString(),
      history: getHistory(),
      favorites: getFavorites(),
      settings: getSettings(),
    },
    null,
    2
  );
}

function _sanitizeImportedItem(x, includeFormat = false) {
  if (!x || typeof x !== "object" || typeof x.url !== "string") return null;
  const trimmedUrl = x.url.trim();
  if (!/^https?:\/\//i.test(trimmedUrl) || trimmedUrl.length > 2048) return null;
  const rawThumb = typeof x.thumbnail === "string" ? x.thumbnail.trim() : "";
  const safeThumb = /^https?:\/\//i.test(rawThumb) && rawThumb.length <= 2048 ? rawThumb : "";
  const base = {
    id: typeof x.id === "string" ? x.id.slice(0, 64) : `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    url: trimmedUrl,
    title: typeof x.title === "string" ? x.title.slice(0, 200) : "Saved media",
    uploader: typeof x.uploader === "string" ? x.uploader.slice(0, 120) : "",
    platform: typeof x.platform === "string" ? x.platform.slice(0, 32) : "web",
    platform_name: typeof x.platform_name === "string" ? x.platform_name.slice(0, 48) : "Web",
    thumbnail: safeThumb,
    description: typeof x.description === "string" ? x.description.slice(0, 600) : "",
    mode: typeof x.mode === "string" ? x.mode.slice(0, 24) : "video",
    savedAt: typeof x.savedAt === "string" ? x.savedAt.slice(0, 40) : new Date().toISOString(),
  };
  if (includeFormat) {
    base.formatLabel = typeof x.formatLabel === "string" ? x.formatLabel.slice(0, 64) : "MP4";
    base.fileSize = typeof x.fileSize === "number" && Number.isFinite(x.fileSize) && x.fileSize >= 0 ? x.fileSize : null;
  }
  return base;
}

export function importLibraryJson(rawText) {
  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== "object") throw new Error("Invalid backup file.");
  if (Array.isArray(parsed.history)) {
    const cleanImported = parsed.history.map((x) => _sanitizeImportedItem(x, true)).filter(Boolean);
    const merged = [...cleanImported, ...getHistory()];
    const seen = new Set();
    const unique = merged.filter((x) => {
      if (!x || !x.url) return false;
      const key = `${x.url}|${x.formatLabel || ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    writeJson(HISTORY_KEY, unique.slice(0, 150));
  }
  if (Array.isArray(parsed.favorites)) {
    const cleanImported = parsed.favorites.map((x) => _sanitizeImportedItem(x, false)).filter(Boolean);
    const merged = [...cleanImported, ...getFavorites()];
    const seen = new Set();
    const unique = merged.filter((x) => {
      if (!x || !x.url || seen.has(x.url)) return false;
      seen.add(x.url);
      return true;
    });
    writeJson(FAVORITES_KEY, unique.slice(0, 200));
  }
  return { historyCount: getHistory().length, favoritesCount: getFavorites().length };
}

export function clearAllLocalData() {
  localStorage.removeItem(HISTORY_KEY);
  localStorage.removeItem(FAVORITES_KEY);
}

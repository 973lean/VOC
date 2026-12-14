// Grab settings, shared by the service worker and the app page. Saved as "options" in chrome.storage.local.
const DEFAULT_OPTIONS = {
  amazon: { stars: [5, 4, 3, 2, 1], per: 100 },
  tiktok: { max: 500, replies: true },
  trustpilot: { stars: [5, 4, 3, 2, 1], per: 100 },
  reddit: { more: true, moreMax: 60 },
  youtube: { key: "" },
  tabs: 1,          // worker windows working at once (YouTube runs alongside, it needs none)
  pauseMin: 3,      // seconds between items, picked at random in this range
  pauseMax: 8,
  timeoutMin: 20,   // an item taking longer is stopped, keeping what it got
  retries: 2,
  window: "normal", // "normal" (opens behind your windows) or "minimized"
  appCode: "",      // extension: the VOC desktop app's code (its Settings); when set, right-clicked links go to the app
};

function mergeOptions(o = {}) {
  const m = { ...DEFAULT_OPTIONS, ...o };
  for (const p of ["amazon", "tiktok", "trustpilot", "reddit", "youtube"]) m[p] = { ...DEFAULT_OPTIONS[p], ...(o[p] || {}) };
  return m;
}

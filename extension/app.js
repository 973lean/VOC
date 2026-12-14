// The app page: Home (every platform at once) and one tab per platform, each with its links, Grab controls and CSV
// download; settings in a sheet. It is a live view of what the engine (background.js) keeps in chrome.storage.local;
// links and runs change only through messages to it. The same page runs in the extension and the desktop app.
// The address's #part remembers the tab (app.html#all, app.html#amazon).

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
const plural = (n, word) => `${Number(n).toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const send = msg => chrome.runtime.sendMessage(msg);
const ALL = "all";
const MODES = [ALL, ...PLATFORMS];
const TITLES = { [ALL]: "Home", ...NAMES };
const ICONS = {
  reddit: '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
  youtube: '<path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  amazon: '<path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9z"/>',
  tiktok: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M10.5 9.5v5l4-2.5z"/>',
  trustpilot: '<path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.3 7.5 9.5 4.4-1.2 7.5-4.9 7.5-9.5V6z"/><path d="m8.8 12.2 2.2 2.2 4.3-4.6"/>',
};
const icon = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[p]}</svg>`;
const desktop = window.ctcDesktop || null;
if (desktop) document.body.classList.add("desktop");

let mode = ALL;
let jobs = [], run = { platforms: [], messages: {}, login: {} }, options = DEFAULT_OPTIONS;

let toastTimer = 0;
function say(msg, kind) {
  const el = $("status");
  el.textContent = msg;
  el.className = "toast" + (msg ? " show" : "") + (kind ? " " + kind : "");
  clearTimeout(toastTimer);
  if (msg) toastTimer = setTimeout(() => el.classList.remove("show"), kind === "err" ? 7000 : 3500);
}
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const recall = k => { try { return localStorage.getItem(k); } catch { return null; } };
const scope = () => mode === ALL ? PLATFORMS : [mode];            // the platforms this tab covers
const mine = (p = mode) => jobs.filter(j => p === ALL || j.platform === p);
const isOn = p => (run.platforms || []).includes(p);
const waitsLogin = p => !!(run.login || {})[p];
const runnable = j => j.status === "waiting" || j.status === "partial" || j.status === "login";

// ---------- tabs ----------

$("tabs").innerHTML = MODES.map(p => `<button class="tab" role="tab" data-mode="${p}">${TITLES[p]}<span class="live" data-live="${p}"></span></button>`).join("");
$("tabs").addEventListener("click", e => { const t = e.target.closest(".tab"); if (t) setMode(t.dataset.mode); });
window.addEventListener("hashchange", () => setMode(location.hash.slice(1)));

$("cards").innerHTML = PLATFORMS.map(p =>
  `<button class="card" data-mode="${p}" data-p="${p}"><span class="ico">${icon(p)}</span><span class="name">${NAMES[p]}</span>` +
  `<span class="num" data-num="${p}">0</span><span class="cap" data-cap="${p}"></span><span class="state" data-saved="${p}"></span></button>`).join("");

// How much each platform grabs per link, shown on its Home card.
function capText(p) {
  const o = options[p] || {}, stars = (o.stars || []).length, n = Number(o.per) || 0;
  if (p === "amazon" || p === "trustpilot") return !stars ? "No stars picked" : `${n ? n : "All"} per star${stars < 5 ? ` · ${stars} star${stars === 1 ? "" : "s"}` : ""}`;
  if (p === "tiktok") return `${Number(o.max) || "All"} comments${o.replies === false ? "" : " + replies"}`;
  if (p === "reddit") return o.more ? "All comments" : "Visible comments";
  return "All comments";
}
$("cards").addEventListener("click", e => { const c = e.target.closest(".card"); if (c) setMode(c.dataset.mode); });

function setMode(m, quiet) {
  mode = MODES.includes(m) ? m : ALL;
  document.body.dataset.mode = mode;
  history.replaceState(null, "", mode === ALL ? location.pathname : "#" + mode);
  $("heading").textContent = TITLES[mode];
  document.title = mode === ALL ? "Comments to CSV" : `${NAMES[mode]} · Comments to CSV`;
  for (const t of document.querySelectorAll(".tab")) t.setAttribute("aria-selected", String(t.dataset.mode === mode));
  if (!quiet) say("");
  $("bar").placeholder = mode === ALL ? "Paste links" : `Paste ${NAMES[mode]} links`;
  setLayout(recall("layout:" + mode) || "lean", true);
  $("repeat").checked = recall("repeat:" + mode) === "1";
  $("fileName").value = recall("fileName:" + mode) || "";
  $("fileName").placeholder = mode === ALL ? "File name" : `${mode}_${today()}`;
  window.scrollTo(0, 0);
  render();
  renderDownload();
}

function renderCards() {
  for (const p of PLATFORMS) {
    const list = mine(p), done = list.filter(j => j.status === "done").length, on = isOn(p);
    document.querySelector(`[data-num="${p}"]`).textContent = list.length;
    document.querySelector(`[data-cap="${p}"]`).textContent = capText(p);
    const el = document.querySelector(`[data-saved="${p}"]`);
    el.classList.toggle("live", on);
    el.textContent = on ? `Grabbing · ${done}/${list.length}` : waitsLogin(p) ? "Sign in" : list.length ? (done ? `${done} done` : "Ready") : "";
    document.querySelector(`.card[data-p="${p}"]`).classList.toggle("empty", !list.length);
    document.querySelector(`[data-live="${p}"]`).className = "live" + (on ? " on" : waitsLogin(p) ? " wait" : "");
  }
}

// ---------- the list ----------

const pageOf = j => {
  if (!j.id) return j.raw;
  if (j.platform === "reddit") return (j.url || "").replace(/\.json.*$/, "");
  if (j.platform === "amazon") return `https://www.${j.host || "amazon.com"}/dp/${j.id}`;
  return (j.url || j.raw).split("#")[0];
};

function jobRow(j) {
  const s = j.status;
  const known = j.total !== "" && j.total != null;
  const count = j.items ? plural(j.items, ITEM_NOUN[j.platform]) + (known ? ` / ~${Number(j.total).toLocaleString()}` : "")
    : known && j.platform === "reddit" ? `~${plural(Number(j.total), "comment")}` + (s === "waiting" ? " · waiting" : "")
    : s === "waiting" ? (j.platform === "reddit" && j.id && !j.counted ? "counting…" : "waiting") : "";
  const line = s === "running" ? j.progress
    : s === "failed" || s === "login" ? j.error
    : s === "partial" ? `Stopped early${j.note ? ` (${j.note})` : ""}`
    : s === "waiting" ? j.error || (j.platform === "reddit" && j.countError ? j.countError : "")
    : j.note;
  const again = (s === "done" || s === "failed" || s === "partial") && !isOn(j.platform)
    ? `<button class="x" data-regrab="${esc(j.key)}" title="Grab again" aria-label="Grab again">&#8635;</button>` : "";
  return `<li data-s="${s}"><span class="dot"></span>` +
    `<span class="title"><a href="${esc(pageOf(j))}" target="_blank" rel="noopener">${esc(j.title || j.label)}</a></span>` +
    `<span class="count">${esc(count)}</span><span class="rowacts">${again}` +
    `<button class="x" data-remove="${esc(j.key)}" title="Remove" aria-label="Remove">&times;</button></span>` +
    (line ? `<span class="say">${esc(line)}</span>` : "") + "</li>";
}

function renderList() {
  if (mode === ALL) { $("list").innerHTML = ""; return; }
  const list = mine();
  $("list").innerHTML = list.length ? `<ul class="list">${list.map(jobRow).join("")}</ul>` : "";
}

// The Reddit threads' comment counts, as Reddit reports them before grabbing (actual counts once grabbed).
function redditTotal() {
  const counted = mine("reddit").filter(j => j.total !== "" && j.total != null);
  return counted.reduce((n, j) => n + Number(j.total), 0);
}

function renderView() {
  renderList();
  const list = mine(), n = s => list.filter(j => j.status === s).length, ps = scope();
  const running = ps.filter(isOn), waiting = ps.filter(waitsLogin);
  // Links that Grab all would start: waiting ones on platforms that aren't grabbing already.
  const startable = list.filter(j => runnable(j) && !isOn(j.platform)).length;
  const failed = n("failed"), finished = n("done") + failed;
  $("fill").parentElement.classList.toggle("on", running.length > 0);
  $("fill").style.width = list.length && running.length ? `${Math.max(2, (finished / list.length) * 100)}%` : "0";
  $("grab").hidden = running.length > 0 && !startable;
  $("grab").textContent = startable ? `Grab all (${startable})` : "Grab all";
  $("grab").disabled = !startable;
  $("stop").hidden = !running.length;
  $("retry").hidden = !failed || running.length > 0;
  $("retry").textContent = `Retry failed (${failed})`;
  $("showWorker").hidden = ![...running, ...waiting].some(p => p !== "youtube");
  const sub = mode === "reddit" && redditTotal() ? ` <span class="sub" id="redditTotal">~${plural(redditTotal(), "comment")}</span>` : "";
  $("heading").innerHTML = esc(TITLES[mode]) + sub;
  $("banner").hidden = !waiting.length;
  $("bannerText").textContent = waiting.map(p => run.messages?.[p] || `${NAMES[p]} wants you to sign in.`).join(" ");
}

function render() {
  renderCards();
  renderView();
}

// ---------- settings ----------

$("settingsBtn").addEventListener("click", () => { fillOptions(); $("settings").showModal(); });
$("settings").addEventListener("click", e => { if (e.target === $("settings")) $("settings").close(); });

for (const box of document.querySelectorAll("[data-stars]")) {
  const p = box.dataset.stars;
  box.innerHTML = `<label class="chip"><input type="checkbox" data-all="${p}"><span>All</span></label>` +
    [5, 4, 3, 2, 1].map(s => `<label class="chip"><input type="checkbox" data-star="${p}" value="${s}"><span>${s}&#9733;</span></label>`).join("");
}

function getPath(o, path) { return path.split(".").reduce((x, k) => x && x[k], o); }
function setPath(o, path, v) { const ks = path.split("."), last = ks.pop(); ks.reduce((x, k) => x[k], o)[last] = v; }

function fillOptions() {
  for (const el of document.querySelectorAll("[data-opt]")) {
    const v = getPath(options, el.dataset.opt);
    if (el.type === "checkbox") el.checked = !!v;
    else el.value = v === 0 && el.placeholder === "All" ? "" : v ?? "";
  }
  for (const p of ["amazon", "trustpilot"]) {
    const on = options[p].stars.map(Number);
    for (const c of document.querySelectorAll(`[data-star="${p}"]`)) c.checked = on.includes(Number(c.value));
    document.querySelector(`[data-all="${p}"]`).checked = on.length === 5;
  }
}

function readOptions() {
  const o = structuredClone(options);
  for (const el of document.querySelectorAll("[data-opt]")) {
    let v = el.type === "checkbox" ? el.checked : el.value;
    if (el.type === "number") v = el.value === "" ? 0 : Math.max(0, Number(el.value) || 0);
    if (el.dataset.opt === "tabs") v = Number(v);
    setPath(o, el.dataset.opt, v);
  }
  if (o.amazon.per > 100) o.amazon.per = 100;
  if (o.pauseMax < o.pauseMin) o.pauseMax = o.pauseMin;
  o.timeoutMin = Math.max(2, o.timeoutMin || 20);
  for (const p of ["amazon", "trustpilot"])
    o[p].stars = [...document.querySelectorAll(`[data-star="${p}"]`)].filter(c => c.checked).map(c => Number(c.value));
  return o;
}

// Amazon or Trustpilot with no star level ticked would grab nothing.
const noStars = () => ["amazon", "trustpilot"].filter(p => scope().includes(p) && !options[p].stars.length);

// Settings live in two places: the limits under the paste bar and the Settings sheet.
const onOptionInput = e => {
  // "All" is handled here, not in a change listener: change fires after input and would undo it.
  const all = e.target.dataset.all;
  if (all) for (const c of document.querySelectorAll(`[data-star="${all}"]`)) c.checked = e.target.checked;
  for (const p of ["amazon", "trustpilot"])
    document.querySelector(`[data-all="${p}"]`).checked = [...document.querySelectorAll(`[data-star="${p}"]`)].every(c => c.checked);
  options = readOptions();
  chrome.storage.local.set({ options });
  renderCards();
};
$("opts").addEventListener("input", onOptionInput);
$("limits").addEventListener("input", onOptionInput);
$("resetOpts").addEventListener("click", () => { options = mergeOptions({}); chrome.storage.local.set({ options }); fillOptions(); });

// ---------- download ----------

const today = () => new Date().toISOString().slice(0, 10);
const subjects = (p, n) => n === 1 ? SUBJECT_NOUN[p] : SUBJECT_NOUN[p].replace(/y$/, "ie") + "s";

// The name typed in the dock: used as-is on a platform's tab, as a prefix on Home (skincare -> skincare_reddit.csv).
// Blank gives the usual <platform>_<date>.csv.
const typedName = () => $("fileName").value.trim().replace(/\.csv$/i, "").replace(/[\\/:*?"<>|]+/g, "-").replace(/^[.\s-]+|[.\s]+$/g, "");
const fileNameFor = p => { const n = typedName(); return !n ? `${p}_${today()}.csv` : mode === ALL ? `${n}_${p}.csv` : `${n}.csv`; };
$("fileName").addEventListener("input", () => remember("fileName:" + mode, $("fileName").value));

function setLayout(v, quiet) {
  $("layout").value = v;
  for (const b of document.querySelectorAll("[data-layout]")) b.setAttribute("aria-checked", String(b.dataset.layout === v));
  $("repeatLabel").hidden = v === "lean";
  if (!quiet) { remember("layout:" + mode, v); renderDownload(); }
}
$("layoutSeg").addEventListener("click", e => { const b = e.target.closest("[data-layout]"); if (b) setLayout(b.dataset.layout); });
$("repeat").addEventListener("change", () => { remember("repeat:" + mode, $("repeat").checked ? "1" : "0"); renderDownload(); });

// One file per platform on this tab, from the grabbed data, in the order the links were added.
async function loadFiles() {
  const layout = $("layout").value, repeat = $("repeat").checked;
  const keys = mine().map(j => ({ p: j.platform, k: storeKey(j) }));
  const got = await chrome.storage.local.get(keys.map(x => "d:" + x.k));
  return scope().map(p => {
    const threads = keys.filter(x => x.p === p && got["d:" + x.k]).map(x => unpackThread(got["d:" + x.k]));
    const columns = COLUMN_SETS[p][layout];
    return { p, threads: threads.length, columns, name: fileNameFor(p), rows: threads.flatMap(t => buildRows(p, t, layout, repeat)) };
  }).filter(f => f.threads);
}

let files = [];
async function renderDownload() {
  const at = mode, got = await loadFiles();
  if (at !== mode) return;
  files = got;
  $("download").disabled = !files.length;
  $("clear").hidden = !mine().length;
  const rowCount = files.reduce((n, f) => n + f.rows.length, 0);
  $("download").textContent = files.length > 1 ? `Download ${files.length} CSVs` : "Download";
  $("summary").textContent = !files.length ? ""
    : mode === ALL ? plural(rowCount, "row")
    : `${files[0].threads.toLocaleString()} ${subjects(files[0].p, files[0].threads)} · ${plural(rowCount, "row")}`;
}

$("download").addEventListener("click", async () => {
  await renderDownload();
  for (const f of files) f.name = fileNameFor(f.p);
  for (const f of files) {
    const url = URL.createObjectURL(new Blob([toCsv(f.rows, f.columns)], { type: "text/csv;charset=utf-8" }));
    await chrome.downloads.download({ url, filename: f.name, conflictAction: "uniquify" });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  say(files.length > 1 ? `Saved ${files.length} CSVs` : `Saved ${files[0].name}`, "ok");
});

// ---------- actions ----------

// Links are filed under their own platform, whichever tab they were pasted on.
async function addLinks(text) {
  const r = await send({ cmd: "add", text });
  if (r.error) return say(r.error, "err");
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0), added = sum(r.by), dupes = sum(r.dupes);
  if (!added && !dupes) return say("No supported links", "err");
  if (mode === ALL) {
    const by = Object.entries(r.by).map(([p, n]) => `${n} ${NAMES[p]}`).join(", ");
    return say(`${plural(added, "link")} added${Object.keys(r.by).length > 1 ? ` (${by})` : ""}` + (dupes ? `, ${plural(dupes, "duplicate")} skipped` : ""), added ? "ok" : "");
  }
  const here = r.by[mode] || 0, hereDupes = r.dupes[mode] || 0;
  const elsewhere = Object.entries(r.by).filter(([p]) => p !== mode).map(([p, n]) => `${n} to ${NAMES[p]}`);
  say([`${plural(here, "link")} added` + (hereDupes ? `, ${plural(hereDupes, "duplicate")} skipped` : ""), ...elsewhere].join(" · "), here || !elsewhere.length ? "ok" : "");
}

$("bar").addEventListener("keydown", e => {
  if (e.key !== "Enter" || !$("bar").value.trim()) return;
  addLinks($("bar").value);
  $("bar").value = "";
});
document.addEventListener("paste", e => {
  if (e.target.closest && e.target.closest("#settings, #fileName, select, textarea")) return;
  const text = (e.clipboardData.getData("text") || "").trim();
  if (!text) return;
  e.preventDefault();
  addLinks(text);
});

$("list").addEventListener("click", async e => {
  const t = e.target.closest("button");
  if (!t) return;
  if (t.dataset.remove) {
    const j = jobs.find(x => x.key === t.dataset.remove);
    if (j && j.items && !confirm(`Remove "${j.title || j.label}" and the ${plural(j.items, ITEM_NOUN[j.platform])} it grabbed?`)) return;
    await send({ cmd: "remove", key: t.dataset.remove });
  } else if (t.dataset.regrab) {
    await send({ cmd: "regrab", key: t.dataset.regrab });
  }
});

// Starts every platform on this tab that has links waiting.
$("grab").addEventListener("click", async () => {
  const empty = noStars().filter(p => mine(p).some(runnable));
  if (empty.length) return say(`Pick a star level for ${empty.map(p => NAMES[p]).join(" and ")}`, "err");
  say("");
  for (const p of scope()) if (!isOn(p) && mine(p).some(runnable)) await send({ cmd: "start", platform: p });
});
$("bannerResume").addEventListener("click", async () => { for (const p of scope().filter(waitsLogin)) await send({ cmd: "start", platform: p }); });
$("stop").addEventListener("click", async () => { for (const p of scope().filter(isOn)) await send({ cmd: "stop", platform: p }); });
$("retry").addEventListener("click", async () => { for (const p of scope()) if (mine(p).some(j => j.status === "failed")) await send({ cmd: "retry", platform: p }); });
$("showWorker").addEventListener("click", async () => { const r = await send({ cmd: "showWorker" }); if (r.error) say(r.error, "err"); });
// Opens the page that asked for a login in a normal window, so you log in as yourself. Amazon's reviews page sends you
// to its sign-in page and back.
$("bannerLogin").addEventListener("click", async () => {
  for (const p of scope().filter(waitsLogin)) {
    const j = mine(p).find(x => x.status === "login");
    if (!j) continue;
    const url = j.platform === "amazon" && j.id ? `https://www.${j.host || "amazon.com"}/product-reviews/${j.id}/` : pageOf(j);
    await chrome.tabs.create({ url, active: true });
  }
});
$("clear").addEventListener("click", async () => {
  const what = mode === ALL ? "every link on every platform" : `all ${NAMES[mode]} links`;
  if (mine().some(j => j.items) && !confirm(`Remove ${what} and what they grabbed?`)) return;
  await send(mode === ALL ? { cmd: "clear" } : { cmd: "clear", platform: mode });
});

// ---------- updates (desktop app) ----------

if (desktop) {
  $("updates").hidden = false;
  $("appVersion").textContent = `Version ${desktop.version}`;
  const STATES = { checking: "Checking…", none: "Up to date", available: "Downloading…", ready: "Ready", error: "Couldn't check", off: "Off" };
  desktop.onUpdate(u => {
    $("updateState").textContent = u.state === "downloading" ? `Downloading ${Math.round(u.percent || 0)}%` : STATES[u.state] || "";
    $("updateBtn").hidden = u.state !== "ready";
    $("checkUpdate").textContent = u.state === "ready" ? "Restart now" : "Check now";
    if (u.state === "ready" && u.version) $("updateBtn").textContent = `Restart to update`;
  });
  $("checkUpdate").addEventListener("click", () => $("checkUpdate").textContent === "Restart now" ? desktop.installUpdate() : desktop.checkUpdate());
  $("updateBtn").addEventListener("click", () => desktop.installUpdate());
}

// ---------- live updates ----------

const platformOfKey = k => k.startsWith("yt_") ? "youtube" : k.startsWith("amz_") ? "amazon" : k.startsWith("tt_") ? "tiktok" : k.startsWith("tp_") ? "trustpilot" : "reddit";
let frame = 0, dlTimer = 0;
const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); };
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== "local") return;
  if (ch.jobs) jobs = ch.jobs.newValue || [];
  if (ch.run) run = ch.run.newValue || { platforms: [], messages: {}, login: {} };
  if (ch.options) { options = mergeOptions(ch.options.newValue); if (!document.activeElement?.dataset?.opt) fillOptions(); schedule(); }
  if (ch.jobs || ch.run) schedule();
  if (ch.jobs || Object.keys(ch).some(k => k.startsWith("d:") && scope().includes(platformOfKey(k.slice(2))))) {
    clearTimeout(dlTimer);
    dlTimer = setTimeout(renderDownload, scope().some(isOn) ? 3000 : 300);
  }
});

(async () => {
  const s = await chrome.storage.local.get(["jobs", "run", "options"]);
  jobs = s.jobs || [];
  run = { platforms: [], messages: {}, login: {}, ...(s.run && Array.isArray(s.run.platforms) ? s.run : {}) };
  options = mergeOptions(s.options);
  fillOptions();
  setMode(location.hash.slice(1));
  $("version").textContent = `Version ${chrome.runtime.getManifest().version}`;
  // Just reloaded into a newer version (see checkForUpdate in background.js).
  const { updated } = await chrome.storage.local.get("updated");
  if (updated) { say(`Updated to ${updated.to}`, "ok"); chrome.storage.local.remove("updated"); }
})();

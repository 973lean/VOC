// The app page: a menu, then either Universal (every platform at once) or one platform's page, each with its links,
// Grab controls, settings and CSV download. It is a live view of what the service worker keeps in
// chrome.storage.local; links and runs change only through messages to the service worker.
// The address's #part remembers the page (app.html#all, app.html#amazon).

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
const plural = (n, word) => `${Number(n).toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const send = msg => chrome.runtime.sendMessage(msg);
const ALL = "all", ASSETS = "assets";
const MODES = [ALL, ...PLATFORMS, ASSETS];
const TITLES = { [ALL]: "Universal", ...NAMES, [ASSETS]: "Amazon Assets Downloader" };
const isAmazonish = p => p === "amazon" || p === ASSETS;
const ICONS = {
  all: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  reddit: '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
  youtube: '<path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  amazon: '<path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9z"/>',
  tiktok: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M10.5 9.5v5l4-2.5z"/>',
  trustpilot: '<path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.3 7.5 9.5 4.4-1.2 7.5-4.9 7.5-9.5V6z"/><path d="m8.8 12.2 2.2 2.2 4.3-4.6"/>',
  assets: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
};
const DESCS = {
  all: "Paste links from any mix of platforms, grab them all in one go, and download a CSV for each platform.",
  reddit: "Threads, every comment and reply, including hidden ones.",
  youtube: "Video details, comments and replies, through the YouTube API.",
  amazon: "Product reviews by star rating, up to 100 per star.",
  tiktok: "Video comments and replies.",
  trustpilot: "Company reviews and the company's replies.",
  assets: "Every customer photo, video and review of a product: download them into folders and build a Notion page.",
};
const icon = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[p]}</svg>`;

document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400..700&display=swap" }));

let mode = "";   // ALL, a platform, or "" for the menu
let jobs = [], run = { platforms: [], messages: {}, login: {} }, options = DEFAULT_OPTIONS;

function say(msg, kind) { $("status").textContent = msg; $("status").className = kind || ""; }
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const recall = k => { try { return localStorage.getItem(k); } catch { return null; } };
const scope = () => mode === ALL ? PLATFORMS : [mode];            // the platforms this page covers
const mine = (p = mode) => jobs.filter(j => p === ALL ? PLATFORMS.includes(j.platform) : j.platform === p);
const isOn = p => (run.platforms || []).includes(p);
const waitsLogin = p => !!(run.login || {})[p];
const runnable = j => j.status === "waiting" || j.status === "partial" || j.status === "login";

// ---------- menu and switching ----------

$("choices").innerHTML = MODES.map(p =>
  `<button class="choice" data-mode="${p}"${p === ALL ? "" : ` data-p="${p}"`}><span class="ico">${icon(p)}</span>` +
  `<span class="name">${TITLES[p]}${p === ALL ? '<span class="tag">All platforms</span>' : ""}</span>` +
  `<span class="desc">${DESCS[p]}</span><span class="saved" data-saved="${p}"></span></button>`).join("");
for (const c of document.querySelectorAll(".choice")) c.addEventListener("click", () => setMode(c.dataset.mode));
$("back").addEventListener("click", () => setMode(""));
window.addEventListener("hashchange", () => setMode(location.hash.slice(1)));

function setMode(m, quiet) {
  mode = MODES.includes(m) ? m : "";
  document.body.dataset.mode = mode;
  history.replaceState(null, "", mode ? "#" + mode : location.pathname);
  $("heading").textContent = mode ? TITLES[mode] : "Comments to CSV";
  document.title = mode ? `${TITLES[mode]}: Comments to CSV` : "Comments to CSV";
  $("modeIco").innerHTML = mode ? icon(mode) : "";
  $("back").hidden = !mode;
  $("menu").hidden = !!mode;
  $("view").hidden = !mode;
  if (!quiet) say("");
  if (mode) {
    $("bar").placeholder = mode === ALL ? "Paste links from Reddit, YouTube, Amazon, TikTok or Trustpilot" : mode === ASSETS ? "Paste Amazon product links" : `Paste ${NAMES[mode]} links`;
    $("settingsTitle").textContent = mode === ALL ? "Settings for every platform" : `${NAMES[mode]} settings`;
    $("settings").open = recall("settingsOpen:" + mode) === "1";
    $("layout").value = recall("layout:" + mode) || "lean";
    $("repeat").checked = recall("repeat:" + mode) === "1";
    $("previewBox").open = false;
    $("fileName").value = recall("fileName:" + mode) || "";
    $("fileName").placeholder = mode === ALL ? `e.g. skincare (blank for ${PLATFORMS[0]}_${today()}.csv and so on)` : mode === ASSETS ? `amazon-assets_${today()}` : `${mode}_${today()}`;
    $("fileExt").textContent = mode === ALL ? "_reddit.csv, _amazon.csv …" : mode === ASSETS ? "/ in Downloads" : ".csv";
    $("fileNameLabel").textContent = mode === ASSETS ? "Folder" : "File name";
  }
  window.scrollTo(0, 0);
  render();
  renderDownload();
  if (mode) $("bar").focus();
}

function renderMenu() {
  for (const el of document.querySelectorAll("[data-saved]")) {
    const m = el.dataset.saved, ps = m === ALL ? PLATFORMS : [m], list = mine(m), done = list.filter(j => j.status === "done").length;
    const on = ps.some(isOn);
    el.classList.toggle("live", on);
    el.textContent = on ? `Grabbing, ${done} of ${list.length} done`
      : ps.some(waitsLogin) ? "Waiting for a login"
      : list.length ? `${plural(list.length, "link")}${done ? `, ${done} done` : ""}` : "";
  }
}

// ---------- Universal or one platform ----------

const pageOf = j => {
  if (!j.id) return j.raw;
  if (j.platform === "reddit") return (j.url || "").replace(/\.json.*$/, "");
  if (isAmazonish(j.platform)) return `https://www.${j.host || "amazon.com"}/dp/${j.id}`;
  return (j.url || j.raw).split("#")[0];
};

function jobRow(j) {
  const s = j.status;
  const known = j.total !== "" && j.total != null;
  const count = j.items && j.platform === ASSETS ? `${plural(j.items, "review")} · ${plural(j.photos || 0, "photo")} · ${plural(j.videos || 0, "video")}`
    : j.items ? plural(j.items, ITEM_NOUN[j.platform]) + (known ? ` / ~${Number(j.total).toLocaleString()}` : "")
    : known && j.platform === "reddit" ? `~${plural(Number(j.total), "comment")}` + (s === "waiting" ? " · waiting" : "")
    : s === "waiting" ? (j.platform === "reddit" && j.id && !j.counted ? "counting…" : "waiting") : "";
  const line = s === "running" ? j.progress
    : s === "failed" || s === "login" ? j.error
    : s === "partial" ? `Stopped early${j.note ? ` (${j.note})` : ""}; Grab all carries on`
    : s === "waiting" ? j.error || (j.platform === "reddit" && j.countError ? `Couldn't count the comments: ${j.countError}` : "")
    : j.note;
  const again = (s === "done" || s === "failed" || s === "partial") && !isOn(j.platform)
    ? `<button class="x" data-regrab="${esc(j.key)}" title="Grab again" aria-label="Grab again">&#8635;</button>` : "";
  return `<li data-s="${s}"><span class="dot"></span>` +
    `<span class="title"><a href="${esc(pageOf(j))}" target="_blank" rel="noopener">${esc(j.title || j.label)}</a></span>` +
    `<span class="count">${esc(count)}</span>${again}` +
    `<button class="x" data-remove="${esc(j.key)}" title="Remove" aria-label="Remove">&times;</button>` +
    (line ? `<span class="say">${esc(line)}</span>` : "") + "</li>";
}

function renderList() {
  const list = mine();
  $("linkCount").textContent = list.length;
  if (!list.length) {
    $("list").innerHTML = `<ul class="list"><li class="empty">No links yet. Paste one or a whole list (<kbd>Ctrl</kbd>+<kbd>V</kbd>), or type a link and press <kbd>Enter</kbd>.</li></ul>`;
    return;
  }
  if (mode !== ALL) { $("list").innerHTML = `<ul class="list">${list.map(jobRow).join("")}</ul>`; return; }
  $("list").innerHTML = PLATFORMS.filter(p => list.some(j => j.platform === p)).map(p => {
    const group = mine(p), done = group.filter(j => j.status === "done").length;
    return `<div class="group" data-p="${p}"><div class="ghead"><span class="ico">${icon(p)}</span><span class="name">${NAMES[p]}</span>` +
      `<span class="count">${plural(group.length, "link")}${done ? ` · ${done} done` : ""}${p === "reddit" ? redditTotal().short : ""}</span></div>` +
      `<ul class="list">${group.map(jobRow).join("")}</ul></div>`;
  }).join("");
}

// The Reddit threads' comment counts, as Reddit reports them before grabbing (actual counts once grabbed).
function redditTotal() {
  const threads = mine("reddit"), counted = threads.filter(j => j.total !== "" && j.total != null);
  const sum = counted.reduce((n, j) => n + Number(j.total), 0), pending = threads.filter(j => j.id && !j.counted && !j.items).length;
  const share = threads.filter(j => !j.id).length, missing = threads.length - counted.length - pending - share;
  if (!threads.length) return { line: "", short: "" };
  return {
    short: counted.length ? ` · ~${plural(sum, "comment")}` : "",
    line: (counted.length ? `Reddit reports about ${plural(sum, "comment")} in ${plural(counted.length, "thread")}.` : "") +
      (pending ? ` Counting ${plural(pending, "thread")}…` : "") + (missing ? ` ${plural(missing, "thread")} couldn't be counted.` : "") +
      (share ? ` ${share === 1 ? "1 share link is" : `${share} share links are`} counted once grabbed.` : ""),
  };
}

function renderView() {
  renderList();
  const rt = redditTotal();
  $("redditCount").hidden = !rt.line || !scope().includes("reddit");
  $("redditCountText").textContent = rt.line.trim();
  const list = mine(), n = s => list.filter(j => j.status === s).length, ps = scope();
  const running = ps.filter(isOn), waiting = ps.filter(waitsLogin);
  // Links that Grab all would start: waiting ones on platforms that aren't grabbing already.
  const startable = list.filter(j => runnable(j) && !isOn(j.platform)).length;
  const failed = n("failed"), finished = n("done") + failed;
  $("grabCount").textContent = `${n("done")} / ${list.length}`;
  $("fill").style.width = list.length ? `${(finished / list.length) * 100}%` : "0";
  $("grab").hidden = running.length > 0 && !startable;
  $("grab").textContent = startable ? `Grab all (${startable})` : "Grab all";
  $("grab").disabled = !startable;
  $("stop").hidden = !running.length;
  $("retry").hidden = !failed || running.length > 0;
  $("retry").textContent = `Retry failed (${failed})`;
  $("showWorker").hidden = ![...running, ...waiting].some(p => p !== "youtube");
  const working = list.filter(j => j.status === "running");
  const left = list.filter(j => runnable(j) && isOn(j.platform)).length + working.length;
  const notes = ps.filter(p => !isOn(p) && !waitsLogin(p) && run.messages?.[p]).map(p => mode === ALL ? `${NAMES[p]}: ${run.messages[p]}` : run.messages[p]);
  $("runMsg").textContent = running.length
    ? `${mode === ALL ? `Grabbing ${running.map(p => NAMES[p]).join(", ")}. ` : ""}Working on ${working.map(j => `"${(j.title || j.label).slice(0, 40)}"`).join(" and ") || "the next link"} · ${left} left. You can close this page.`
      + (notes.length ? " " + notes.join(" ") : "")
    : notes.join(" ");
  $("banner").hidden = !waiting.length;
  $("bannerText").textContent = waiting.map(p => run.messages?.[p] || `${NAMES[p]} wants you to log in.`).join(" ");
}

function render() {
  renderMenu();
  if (mode) renderView();
}

// ---------- settings ----------

const STAR_PLATFORMS = ["amazon", "assets", "trustpilot"];

for (const box of document.querySelectorAll("[data-stars]")) {
  const p = box.dataset.stars;
  box.innerHTML = `<label class="chip"><input type="checkbox" data-all="${p}">All</label>` +
    [5, 4, 3, 2, 1].map(s => `<label class="chip"><input type="checkbox" data-star="${p}" value="${s}">${s}&#9733;</label>`).join("");
}

function getPath(o, path) { return path.split(".").reduce((x, k) => x && x[k], o); }
function setPath(o, path, v) { const ks = path.split("."), last = ks.pop(); ks.reduce((x, k) => x[k], o)[last] = v; }

function fillOptions() {
  for (const el of document.querySelectorAll("[data-opt]")) {
    const v = getPath(options, el.dataset.opt);
    if (el.type === "checkbox") el.checked = !!v;
    else el.value = v === 0 && el.placeholder === "All" ? "" : v ?? "";
  }
  for (const p of STAR_PLATFORMS) {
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
  if (o.assets.per > 100) o.assets.per = 100;
  if (o.pauseMax < o.pauseMin) o.pauseMax = o.pauseMin;
  o.timeoutMin = Math.max(2, o.timeoutMin || 20);
  for (const p of STAR_PLATFORMS)
    o[p].stars = [...document.querySelectorAll(`[data-star="${p}"]`)].filter(c => c.checked).map(c => Number(c.value));
  return o;
}

// Amazon, Amazon Assets or Trustpilot with no star level ticked would grab nothing.
const noStars = () => STAR_PLATFORMS.filter(p => scope().includes(p) && !options[p].stars.length);

const saveOptions = e => {
  // "All" is handled here, not in a change listener: change fires after input and would undo it.
  const all = e.target.dataset.all;
  if (all) for (const c of document.querySelectorAll(`[data-star="${all}"]`)) c.checked = e.target.checked;
  for (const p of STAR_PLATFORMS)
    document.querySelector(`[data-all="${p}"]`).checked = [...document.querySelectorAll(`[data-star="${p}"]`)].every(c => c.checked);
  options = readOptions();
  chrome.storage.local.set({ options });
  const empty = noStars();
  say(empty.length ? `Tick at least one star level for ${empty.map(p => NAMES[p]).join(" and ")}, or it has nothing to grab.` : "", empty.length ? "err" : "");
};
$("opts").addEventListener("input", saveOptions);
$("assets").addEventListener("input", e => { if (e.target.dataset.opt) saveOptions(e); });
$("resetOpts").addEventListener("click", () => { options = mergeOptions({}); chrome.storage.local.set({ options }); fillOptions(); say("Settings reset.", "ok"); });
$("settings").addEventListener("toggle", () => { if (mode) remember("settingsOpen:" + mode, $("settings").open ? "1" : "0"); });

// ---------- download ----------

const today = () => new Date().toISOString().slice(0, 10);
const subjects = (p, n) => n === 1 ? SUBJECT_NOUN[p] : SUBJECT_NOUN[p].replace(/y$/, "ie") + "s";

// The name typed at the top of the page: used as-is on a platform's page, as a prefix in Universal
// (skincare -> skincare_reddit.csv). Blank gives the usual <platform>_<date>.csv.
const typedName = () => $("fileName").value.trim().replace(/\.csv$/i, "").replace(/[\\/:*?"<>|]+/g, "-").replace(/^[.\s-]+|[.\s]+$/g, "");
const fileNameFor = p => { const n = typedName(); return !n ? `${p}_${today()}.csv` : mode === ALL ? `${n}_${p}.csv` : `${n}.csv`; };
$("fileName").addEventListener("input", () => { if (mode) remember("fileName:" + mode, $("fileName").value); });

// One file per platform on this page, from the grabbed data, in the order the links were added.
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
  if (!mode) return;
  if (mode === ASSETS) return typeof renderAssets === "function" && renderAssets();
  const at = mode, got = await loadFiles();
  if (at !== mode) return;
  files = got;
  $("repeatLabel").hidden = $("layout").value === "lean";
  $("download").disabled = !files.length;
  const rowCount = files.reduce((n, f) => n + f.rows.length, 0);
  $("download").textContent = (files.length > 1 ? `Download ${files.length} CSVs` : "Download CSV") + (files.length ? ` · ${plural(rowCount, "row")}` : "");
  const long = files.reduce((n, f) => n + f.rows.filter(r => f.columns.some(c => String(r[c] ?? "").length > EXCEL_CELL_LIMIT)).length, 0);
  $("summary").textContent = !files.length ? "Nothing grabbed yet"
    : files.map(f => `${mode === ALL ? NAMES[f.p] + ": " : ""}${f.threads.toLocaleString()} ${subjects(f.p, f.threads)}, ${plural(f.rows.length, "row")}`).join(" · ") +
      (long ? `. ${plural(long, "row")} over Excel's 32,767-character cell limit (the CSV is complete)` : "");
  renderPreview();
}

function renderPreview() {
  const f = files[0];
  if (mode === ALL || !f || !$("previewBox").open) return;
  $("preview").innerHTML = "<table><tr>" + f.columns.map(c => `<th>${c}</th>`).join("") + "</tr>" +
    f.rows.slice(0, 40).map(r => "<tr>" + f.columns.map(c => `<td>${esc(String(r[c] ?? "").slice(0, 120))}</td>`).join("") + "</tr>").join("") + "</table>";
}

$("layout").addEventListener("change", () => { remember("layout:" + mode, $("layout").value); renderDownload(); });
$("repeat").addEventListener("change", () => { remember("repeat:" + mode, $("repeat").checked ? "1" : "0"); renderDownload(); });
$("previewBox").addEventListener("toggle", renderPreview);
$("download").addEventListener("click", async () => {
  await renderDownload();
  for (const f of files) f.name = fileNameFor(f.p);
  for (const f of files) {
    const url = URL.createObjectURL(new Blob([toCsv(f.rows, f.columns)], { type: "text/csv;charset=utf-8" }));
    await chrome.downloads.download({ url, filename: f.name, conflictAction: "uniquify" });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  say(`Downloaded ${files.map(f => f.name).join(", ")}`, "ok");
});

// ---------- actions ----------

// Links are filed under their own platform. Pasted on the menu, they open Universal.
async function addLinks(text) {
  const r = await send({ cmd: "add", text, into: mode });
  if (r.error) return say(r.error, "err");
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0), added = sum(r.by), dupes = sum(r.dupes);
  if (!added && !dupes) return say(mode === ASSETS ? "No Amazon product links found in that." : mode && mode !== ALL ? `No ${NAMES[mode]} links found in that.` : "No Reddit, YouTube, Amazon, TikTok or Trustpilot links found in that.", "err");
  if (!mode) setMode(ALL, true);
  if (mode === ALL) {
    const by = Object.entries(r.by).map(([p, n]) => `${n} ${NAMES[p]}`).join(", ");
    return say(`${plural(added, "link")} added${Object.keys(r.by).length > 1 ? ` (${by})` : ""}` + (dupes ? `, ${plural(dupes, "duplicate")} skipped` : "") + ".", added ? "ok" : "");
  }
  const here = r.by[mode] || 0, hereDupes = r.dupes[mode] || 0;
  const elsewhere = Object.entries(r.by).filter(([p]) => p !== mode).map(([p, n]) => `${plural(n, `${NAMES[p]} link`)} went to ${NAMES[p]}`);
  say([`${plural(here, "link")} added` + (hereDupes ? `, ${plural(hereDupes, "duplicate")} skipped` : ""), ...elsewhere].join(". ") + ".", here || !elsewhere.length ? "ok" : "");
}

$("bar").addEventListener("keydown", e => {
  if (e.key !== "Enter" || !$("bar").value.trim()) return;
  addLinks($("bar").value);
  $("bar").value = "";
});
document.addEventListener("paste", e => {
  if (e.target.closest && e.target.closest("#opts, #fileName, #assets input, select, textarea")) return;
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
    say("Marked to grab again; new items will merge in. Press Grab all.", "ok");
  }
});

// Starts every platform on this page that has links waiting.
$("grab").addEventListener("click", async () => {
  const empty = noStars().filter(p => mine(p).some(runnable));
  if (empty.length) return say(`Tick at least one star level for ${empty.map(p => NAMES[p]).join(" and ")} in the settings below.`, "err");
  say("");
  for (const p of scope()) if (!isOn(p) && mine(p).some(runnable)) await send({ cmd: "start", platform: p });
});
$("bannerResume").addEventListener("click", async () => { for (const p of scope().filter(waitsLogin)) await send({ cmd: "start", platform: p }); });
$("stop").addEventListener("click", async () => { for (const p of scope().filter(isOn)) await send({ cmd: "stop", platform: p }); });
$("retry").addEventListener("click", async () => { for (const p of scope()) if (mine(p).some(j => j.status === "failed")) await send({ cmd: "retry", platform: p }); });
$("recount").addEventListener("click", async () => { say("Counting the Reddit threads' comments…"); await send({ cmd: "count" }); say("Comment counts updated.", "ok"); });
$("showWorker").addEventListener("click", async () => { const r = await send({ cmd: "showWorker" }); if (r.error) say(r.error, "err"); });
// Opens the page that asked for a login in a normal tab, so you log in with your own browser (the worker window has
// moved on, or closed). Amazon's reviews page sends you to its sign-in page and back.
$("bannerLogin").addEventListener("click", async () => {
  for (const p of scope().filter(waitsLogin)) {
    const j = mine(p).find(x => x.status === "login");
    if (!j) continue;
    const url = isAmazonish(j.platform) && j.id ? `https://www.${j.host || "amazon.com"}/product-reviews/${j.id}/` : pageOf(j);
    await chrome.tabs.create({ url, active: true });
  }
});
$("clear").addEventListener("click", async () => {
  const what = mode === ALL ? "every link on every platform" : `all ${NAMES[mode]} links`;
  if (mine().some(j => j.items) && !confirm(`Remove ${what} and what they grabbed? Download the CSVs first.`)) return;
  await send(mode === ALL ? { cmd: "clear" } : { cmd: "clear", platform: mode });
  say(mode === ALL ? "Cleared." : `${NAMES[mode]} cleared.`, "ok");
});

// ---------- live updates ----------

const platformOfKey = k => k.startsWith("yt_") ? "youtube" : k.startsWith("amza_") ? ASSETS : k.startsWith("amz_") ? "amazon" : k.startsWith("tt_") ? "tiktok" : k.startsWith("tp_") ? "trustpilot" : "reddit";
let frame = 0, dlTimer = 0;
const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); };
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== "local") return;
  if (ch.jobs) jobs = ch.jobs.newValue || [];
  if (ch.run) run = ch.run.newValue || { platforms: [], messages: {}, login: {} };
  if (ch.options) options = mergeOptions(ch.options.newValue);
  if (ch.jobs || ch.run) schedule();
  if (mode && Object.keys(ch).some(k => k.startsWith("d:") && scope().includes(platformOfKey(k.slice(2))))) {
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
  if (updated) { say(`Updated from version ${updated.from} to ${updated.to}.`, "ok"); chrome.storage.local.remove("updated"); }
})();

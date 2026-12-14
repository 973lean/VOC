// The app page: Home (every platform at once) and one tab per platform, each with its links, Grab controls and CSV
// download; settings in a sheet. It is a live view of what the engine (background.js) keeps in chrome.storage.local;
// links and runs change only through messages to it. The same page runs in the extension and the desktop app.
// The address's #part remembers the tab (app.html#all, app.html#amazon).

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
const plural = (n, word) => `${Number(n).toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
// Where the list lives: this app's own engine, or, in the extension once it is paired with the VOC desktop app, the
// app's (lib/link.js). Everything below reads and changes the list only through "be".
const localBackend = {
  remote: false,
  get: k => chrome.storage.local.get(k),
  set: o => chrome.storage.local.set(o),
  remove: k => chrome.storage.local.remove(k),
  send: m => chrome.runtime.sendMessage(m),
  open: url => chrome.tabs.create({ url, active: true }),
};
let be = localBackend;
// Paired but VOC can't be reached (closed, wrong code, versions apart): one list means showing none rather than the
// extension's own.
const offlineBackend = why => ({
  remote: true, offline: true,
  get: async () => ({}), set: async () => { throw new Error(why); }, remove: async () => {},
  send: async () => ({ error: why }), open: async () => { throw new Error(why); },
});
const send = msg => be.send(msg).catch(e => ({ error: e.message }));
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
  document.title = mode === ALL ? "VOC" : `${NAMES[mode]} · VOC`;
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
    const cap = document.querySelector(`[data-cap="${p}"]`);
    cap.textContent = cap.title = capText(p);
    const el = document.querySelector(`[data-saved="${p}"]`);
    el.classList.toggle("live", on);
    el.textContent = on ? `Grabbing · ${done}/${list.length}` : waitsLogin(p) ? "Sign in" : list.length ? (done ? `${done} done` : "Ready") : "";
    document.querySelector(`.card[data-p="${p}"]`).classList.toggle("empty", !list.length);
    document.querySelector(`[data-live="${p}"]`).className = "live" + (on ? " on" : waitsLogin(p) ? " wait" : "");
  }
}

// ---------- the list ----------

const pageOf = j => {
  if (!j.id) return j.raw || "";
  if (j.platform === "reddit") return (j.url || "").replace(/\.json.*$/, "");
  if (j.platform === "amazon") return `https://www.${j.host || "amazon.com"}/dp/${j.id}`;
  return (j.url || j.raw || "").split("#")[0];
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
  return `<li data-s="${s}" data-key="${esc(j.key)}"><span class="dot"></span>` +
    `<span class="title"><a href="${esc(pageOf(j))}" target="_blank" rel="noopener" title="${esc(j.title || j.label)}">${esc(j.title || j.label)}</a></span>` +
    `<span class="count">${esc(count)}</span>` +
    `<button class="x rowmore" data-menu="${esc(j.key)}" title="More" aria-label="More">&#8943;</button>` +
    (line ? `<span class="say">${esc(line)}</span>` : "") + "</li>";
}

// Updates only the rows that changed, in place, so nothing is rebuilt under the pointer. While a menu is open the
// list waits and catches up when it closes.
let listWaits = false;
function renderList() {
  const box = $("list");
  if (mode === ALL) { box.textContent = ""; return; }
  if (!$("menu").hidden) { listWaits = true; return; }
  const list = mine();
  if (!list.length) { box.textContent = ""; return; }
  let ul = box.querySelector("ul.list");
  if (!ul) { box.innerHTML = '<ul class="list"></ul>'; ul = box.firstChild; }
  const have = new Map([...ul.children].map(li => [li.dataset.key, li]));
  const make = html => { const t = document.createElement("template"); t.innerHTML = html; const li = t.content.firstElementChild; li._html = html; return li; };
  let prev = null;
  for (const j of list) {
    const html = jobRow(j);
    let li = have.get(j.key);
    have.delete(j.key);
    if (!li) li = make(html);
    else if (li._html !== html) { const fresh = make(html); li.replaceWith(fresh); li = fresh; }
    const at = prev ? prev.nextSibling : ul.firstChild;
    if (li !== at) ul.insertBefore(li, at);
    prev = li;
  }
  for (const li of have.values()) li.remove();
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
  const finished = n("done") + n("failed");
  $("fill").parentElement.classList.toggle("on", running.length > 0);
  $("fill").style.width = list.length && running.length ? `${Math.max(2, (finished / list.length) * 100)}%` : "0";
  $("grab").hidden = !startable;
  $("grab").textContent = startable ? `Grab all (${startable})` : "Grab all";
  $("grab").disabled = !startable;
  $("stop").hidden = !running.length;
  $("more").hidden = !list.length;
  const sub = mode === "reddit" && redditTotal() ? ` <span class="sub" id="redditTotal">~${plural(redditTotal(), "comment")}</span>` : "";
  $("heading").innerHTML = esc(TITLES[mode]) + sub;
  $("banner").hidden = !waiting.length;
  $("bannerText").textContent = waiting.map(p => run.messages?.[p] || `${NAMES[p]} · sign in`).join(" · ");
}

function render() {
  renderCards();
  renderView();
}

// ---------- settings ----------

function openSheet(view) {
  fillOptions();
  for (const b of document.querySelectorAll("[data-sheet]")) b.setAttribute("aria-selected", String(b.dataset.sheet === view));
  for (const p of document.querySelectorAll("[data-pane]")) p.hidden = p.dataset.pane !== view;
  if (view === "changes") renderChanges();
  if (view === "notes") renderNotes();
  if (!$("settings").open) $("settings").showModal();
  if (view === "notes") $("noteAdd").focus();
}
$("settingsBtn").addEventListener("click", () => openSheet("settings"));
// Enter in a field never closes the sheet; × and Esc do.
$("opts").addEventListener("submit", e => e.preventDefault());
$("closeSheet").addEventListener("click", () => $("settings").close());
$("sheetNav").addEventListener("click", e => { const b = e.target.closest("[data-sheet]"); if (b) openSheet(b.dataset.sheet); });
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
  if (!o.amazon.per || o.amazon.per > 100) o.amazon.per = 100;
  for (const k of ["moreMax"]) if (!o.reddit[k]) o.reddit[k] = DEFAULT_OPTIONS.reddit[k];
  o.retries = Math.min(5, o.retries);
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
  be.set({ options }).catch(e => say(e.message, "err"));
  renderCards();
};
$("opts").addEventListener("input", onOptionInput);
$("limits").addEventListener("input", onOptionInput);
// Leaving a field shows the value that will actually be used.
for (const box of [$("opts"), $("limits")]) box.addEventListener("change", e => { if (e.target.type === "number") fillOptions(); });
$("resetOpts").addEventListener("click", () => { options = mergeOptions({}); be.set({ options }).catch(e => say(e.message, "err")); fillOptions(); });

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
  const got = keys.length ? await be.get(keys.map(x => "d:" + x.k)).catch(() => ({})) : {};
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
  $("dock").hidden = !files.length && document.activeElement !== $("fileName");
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
async function addLinks(text) { sayAdded(await send({ cmd: "add", text })); }
function sayAdded(r, fromChrome) {
  if (r.error) return say(r.error, "err");
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0), added = sum(r.by), dupes = sum(r.dupes);
  if (!added && !dupes) return say("No supported links", "err");
  if (mode === ALL || fromChrome) {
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
  if (e.target !== $("bar") && e.target.closest && e.target.closest("input, textarea, select, [contenteditable], #settings, #capture")) return;
  const text = (e.clipboardData.getData("text") || "").trim();
  if (!text) return;
  e.preventDefault();
  addLinks(text);
});

// ---------- menus: one ⋯ per page and per row, and right-click on a row ----------

let menuOpener = null;
function openMenu(items, at) {
  const m = $("menu"), shown = items.filter(i => !i.hidden);
  if (!shown.length) return;
  menuOpener = document.activeElement;
  m._items = shown;
  m.innerHTML = shown.map((i, k) => `<button role="menuitem" data-k="${k}"${i.danger ? ' class="danger"' : ""}>${esc(i.label)}</button>`).join("");
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(at.x, innerWidth - r.width - 8)) + "px";
  m.style.top = Math.max(8, Math.min(at.y, innerHeight - r.height - 8)) + "px";
  m.querySelector("button").focus();
}
function closeMenu(refocus) {
  if ($("menu").hidden) return;
  $("menu").hidden = true;
  if (refocus && menuOpener && menuOpener.isConnected) menuOpener.focus();
  if (listWaits) { listWaits = false; renderList(); }
}
$("menu").addEventListener("click", e => {
  const b = e.target.closest("[data-k]");
  if (!b) return;
  const item = $("menu")._items[Number(b.dataset.k)];
  closeMenu();
  item.act();
});
document.addEventListener("pointerdown", e => { if (!e.target.closest("#menu, [data-menu], #more")) closeMenu(); });
document.addEventListener("keydown", e => {
  if ($("menu").hidden) return;
  if (e.key === "Escape") { e.preventDefault(); return closeMenu(true); }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const bs = [...$("menu").querySelectorAll("button")], i = bs.indexOf(document.activeElement);
    bs[(i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length].focus();
  }
});
addEventListener("blur", closeMenu);
addEventListener("resize", closeMenu);
document.addEventListener("scroll", closeMenu, true);

// Actions look the link up again when chosen: it may have changed while the menu was open.
function rowItems(j) {
  const s = j.status, now = () => jobs.find(x => x.key === j.key);
  return [
    { label: "Open page", act: () => window.open(pageOf(j), "_blank", "noopener") },
    { label: "Copy link", act: async () => { await navigator.clipboard.writeText(pageOf(j)); say("Copied", "ok"); } },
    { label: "Grab again", hidden: !(s === "done" || s === "failed" || s === "partial") || isOn(j.platform), act: () => {
      const c = now();
      if (c && c.status !== "running" && c.status !== "waiting") send({ cmd: "regrab", key: j.key });
    } },
    { label: "Remove", danger: true, act: async () => {
      const c = now();
      if (!c) return;
      if (c.items && !confirm(`Remove "${c.title || c.label}" and the ${plural(c.items, ITEM_NOUN[c.platform])} it grabbed?`)) return;
      await send({ cmd: "remove", key: j.key });
    } },
  ];
}
const below = el => { const r = el.getBoundingClientRect(); return { x: r.right - 180, y: r.bottom + 6 }; };
$("list").addEventListener("click", e => {
  const b = e.target.closest("[data-menu]");
  if (!b) return;
  const j = jobs.find(x => x.key === b.dataset.menu);
  if (!$("menu").hidden && $("menu")._for === b.dataset.menu) return closeMenu();
  if (j) { openMenu(rowItems(j), below(b)); $("menu")._for = b.dataset.menu; }
});
$("list").addEventListener("contextmenu", e => {
  const li = e.target.closest("li[data-key]");
  if (!li) return;
  const j = jobs.find(x => x.key === li.dataset.key);
  if (!j) return;
  e.preventDefault();
  openMenu(rowItems(j), { x: e.clientX, y: e.clientY });
  $("menu")._for = j.key;
});

$("more").addEventListener("click", () => {
  if (!$("menu").hidden && $("menu")._for === "page") return closeMenu();
  const list = mine(), ps = scope(), failed = list.filter(j => j.status === "failed").length, running = ps.filter(isOn);
  openMenu([
    { label: `Retry failed (${failed})`, hidden: !failed || running.length > 0, act: async () => { for (const p of ps) if (mine(p).some(j => j.status === "failed")) await send({ cmd: "retry", platform: p }); } },
    { label: "Show window", hidden: ![...running, ...ps.filter(waitsLogin)].some(p => p !== "youtube"), act: async () => { const r = await send({ cmd: "showWorker" }); if (r.error) say(r.error, "err"); } },
    { label: "Recount comments", hidden: mode !== "reddit" || running.length > 0, act: async () => { await send({ cmd: "count" }); say("Counted", "ok"); } },
    { label: mode === ALL ? "Clear everything" : `Clear ${NAMES[mode]}`, danger: true, act: async () => {
      const what = mode === ALL ? "every link on every platform" : `all ${NAMES[mode]} links`;
      if (mine().some(j => j.items) && !confirm(`Remove ${what} and what they grabbed?`)) return;
      await send(mode === ALL ? { cmd: "clear" } : { cmd: "clear", platform: mode });
    } },
  ], below($("more")));
  $("menu")._for = "page";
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
// Opens the page that asked for a login in a normal window, so you log in as yourself. Amazon's reviews page sends you
// to its sign-in page and back.
$("bannerLogin").addEventListener("click", async () => {
  for (const p of scope().filter(waitsLogin)) {
    const j = mine(p).find(x => x.status === "login");
    if (!j) continue;
    const url = j.platform === "amazon" && j.id ? `https://www.${j.host || "amazon.com"}/product-reviews/${j.id}/` : pageOf(j);
    await be.open(url);
  }
});

// ---------- updates (desktop app) ----------

if (desktop) {
  $("updates").hidden = false;
  $("appVersion").textContent = `Version ${desktop.version}`;
  const STATES = { checking: "Checking…", none: "Up to date", available: "Downloading…", ready: "Ready · installs on restart", error: "Couldn't check", off: "Off" };
  let ready = false;
  desktop.onUpdate(u => {
    ready = u.state === "ready";
    $("updateState").textContent = (u.state === "downloading" ? `Downloading ${Math.round(u.percent || 0)}%` : STATES[u.state] || "") + (ready && u.version ? ` · ${u.version}` : "");
    $("updateBtn").hidden = !ready;
    $("checkUpdate").textContent = ready ? "Install" : "Check now";
    $("checkUpdate").classList.toggle("primary", ready);
    $("checkUpdate").classList.toggle("ghost", !ready);
  });
  $("checkUpdate").addEventListener("click", () => ready ? desktop.installUpdate() : desktop.checkUpdate());
  $("updateBtn").addEventListener("click", () => desktop.installUpdate());
  // Links right-clicked in Chrome, sent here by the extension.
  desktop.onLinksAdded(r => sayAdded(r, true));
  $("copyCode").addEventListener("click", async () => { await navigator.clipboard.writeText($("linkCode").textContent); say("Copied", "ok"); });
}

// ---------- notes: jot an idea from anywhere; Send turns them into a GitHub issue ----------

const REPO = "973lean/VOC";
let notes = [];
const unsent = () => notes.filter(n => !n.sent);
const saveNotes = () => be.set({ notes }).catch(e => say(e.message, "err"));
function addNote(text) {
  text = text.trim();
  if (!text) return false;
  notes = [...notes, { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text, at: Date.now() }];
  saveNotes();
  renderNotes();
  return true;
}
const noteDate = t => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
function renderNotes() {
  const open = unsent().length;
  $("notesCount").textContent = open || "";
  $("notes").innerHTML = notes.slice().reverse().map(n =>
    `<li${n.sent ? ' class="sent"' : ""}><span class="text">${esc(n.text)}</span><span class="when">${n.sent ? "Sent" : noteDate(n.at)}</span>` +
    `<button type="button" class="x" data-note="${n.id}" aria-label="Delete" title="Delete">&times;</button></li>`).join("");
  $("sendNotes").disabled = !open;
  $("clearSent").hidden = !notes.some(n => n.sent);
  $("notesState").textContent = open ? plural(open, "note") : "";
}
$("noteAdd").addEventListener("keydown", e => {
  if (e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  if (addNote($("noteAdd").value)) $("noteAdd").value = "";
});
$("notes").addEventListener("click", e => {
  const b = e.target.closest("[data-note]");
  if (!b) return;
  notes = notes.filter(n => n.id !== b.dataset.note);
  saveNotes();
  renderNotes();
});
$("clearSent").addEventListener("click", () => { notes = unsent(); saveNotes(); renderNotes(); });
$("sendNotes").addEventListener("click", () => {
  const all = unsent();
  if (!all.length) return;
  const title = `Notes ${new Date().toISOString().slice(0, 10)}`;
  // GitHub refuses very long addresses: send as many as fit (at least one), oldest first; Send again for the rest.
  const address = l => `https://github.com/${REPO}/issues/new?labels=notes&title=${encodeURIComponent(title)}&body=${encodeURIComponent(l.map(n => `- ${n.text}`).join("\n"))}`;
  let list = all;
  while (list.length > 1 && address(list).length > 7000) list = list.slice(0, -1);
  window.open(address(list).slice(0, 8000), "_blank", "noopener");
  if (list.length < all.length) say(`Sent ${list.length} of ${all.length} · Send again for the rest`);
  const ids = new Set(list.map(n => n.id));
  notes = notes.map(n => ids.has(n.id) ? { ...n, sent: Date.now() } : n);
  saveNotes();
  renderNotes();
});

// The capture box: Ctrl+K, or start typing anywhere that isn't a field.
function openCapture(first) {
  closeMenu();
  $("capture").hidden = false;
  const box = $("captureText");
  if (first) box.value += first;
  box.focus();
}
function closeCapture() { $("captureText").blur(); $("capture").hidden = true; }
const typing = t => t && t.closest && t.closest("input, textarea, select, [contenteditable], dialog");
document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
    e.preventDefault();
    return $("settings").open ? openSheet("notes") : openCapture("");
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === " " || typing(e.target) || $("settings").open || !$("capture").hidden) return;
  e.preventDefault();
  openCapture(e.key);
});
$("captureText").addEventListener("keydown", e => {
  if (e.isComposing) return;
  if (e.key === "Escape") { e.stopPropagation(); $("captureText").value = ""; return closeCapture(); }
  if (e.key !== "Enter") return;
  e.preventDefault();
  if (addNote($("captureText").value)) { $("captureText").value = ""; say("Noted", "ok"); }
  closeCapture();
});
// Clicking away keeps what was typed for next time.
$("captureText").addEventListener("blur", () => setTimeout(closeCapture, 0));

// ---------- changes: one short line per change, newest first (changes.json) ----------

let changes = null;
async function renderChanges() {
  if (!changes) { try { changes = await (await fetch("changes.json", { cache: "no-store" })).json(); } catch { changes = []; } }
  $("changes").innerHTML = changes.map(g =>
    `<div class="change"><div class="when">${esc(g.version)}<span>${esc(new Date(g.date + "T12:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }))}</span></div>` +
    `<ul>${g.items.map(i => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("");
}

// ---------- live updates ----------

const platformOfKey = k => k.startsWith("yt_") ? "youtube" : k.startsWith("amz_") ? "amazon" : k.startsWith("tt_") ? "tiktok" : k.startsWith("tp_") ? "trustpilot" : "reddit";
let frame = 0, dlTimer = 0;
const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); };
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && !be.remote) onStore(ch); });
function onStore(ch) {
  if (ch.jobs) jobs = ch.jobs.newValue || [];
  if (ch.run) run = ch.run.newValue || { platforms: [], messages: {}, login: {} };
  if (ch.notes) { notes = ch.notes.newValue || []; renderNotes(); }
  if (ch.options) { options = mergeOptions(ch.options.newValue); if (!document.activeElement?.dataset?.opt) fillOptions(); schedule(); }
  if (ch.jobs || ch.run) schedule();
  if (ch.jobs || Object.keys(ch).some(k => k.startsWith("d:") && scope().includes(platformOfKey(k.slice(2))))) {
    clearTimeout(dlTimer);
    dlTimer = setTimeout(renderDownload, scope().some(isOn) ? 3000 : 300);
  }
}

// Shows a backend's list: on start, and when the extension connects to or leaves the desktop app.
async function useBackend(b) {
  be = b;
  document.body.classList.toggle("remote", !!b.remote);
  document.body.classList.toggle("offline", !!b.offline);
  const s = await b.get(["jobs", "run", "options", "notes"]);
  if (be !== b) return;
  notes = s.notes || [];
  jobs = s.jobs || [];
  run = { platforms: [], messages: {}, login: {}, ...(s.run && Array.isArray(s.run.platforms) ? s.run : {}) };
  options = mergeOptions(s.options);
  fillOptions();
  renderNotes();
  render();
  renderDownload();
}

// ---------- the connection between the extension and the desktop app ----------

const shortId = id => id ? "#" + String(id).slice(0, 4) : "";
function pill(text, kind) {
  $("linkPill").hidden = !text;
  $("linkPillText").textContent = text || "";
  $("linkPill").className = "linkpill " + (kind || "");
}
$("linkPill").addEventListener("click", () => { openSheet("settings"); ($("appCode").offsetParent ? $("appCode") : $("linkCode")).scrollIntoView({ block: "center" }); });

if (desktop) {
  // The app: its code for the extension, and which extension is connected.
  desktop.identity().then(i => { $("linkCode").textContent = i.code; $("version").textContent = `VOC ${i.version} · ${shortId(i.id)}`; });
  $("showExt").addEventListener("click", async () => { const p = await desktop.showExtension(); await navigator.clipboard.writeText(p).catch(() => {}); say("Folder opened · path copied", "ok"); });
  desktop.onChrome(c => {
    const text = !c.connected ? "" : c.ok ? "Chrome" : "Update extension";
    pill(text, c.ok ? "on" : "warn");
    $("chromeStatus").textContent = !c.version ? "Not connected"
      : (c.connected ? (c.ok ? "Connected" : c.api < c.mine ? "Update the extension" : "Update VOC") : "Not connected") + ` · extension ${c.version} ${shortId(c.id)}`;
  });
} else {
  // The extension: paired when VOC's code is saved here; then it shows the app's list and drives the app.
  let link = null, abort = null, retry = 0, me = null, started = false;
  const STATUS = { closed: "VOC isn't open", code: "Wrong code", error: "Can't reach VOC" };
  function linkState(st, app) {
    const ver = app ? `VOC ${app.app} ${shortId(app.id)}` : "";
    if (st === "on") { pill(ver, "on"); $("linkStatus").textContent = `Connected · ${ver}`; }
    else if (st === "update") {
      const who = app && app.api < VOC_LINK.api ? "Update VOC" : "Update the extension";
      pill(who, "warn"); $("linkStatus").textContent = `${who} · ${ver}`;
    } else if (st === "off") { pill(""); $("linkStatus").textContent = "Not paired"; }
    else { pill(STATUS[st] || STATUS.error, "off"); $("linkStatus").textContent = STATUS[st] || STATUS.error; }
  }
  async function connect() {
    clearTimeout(retry);
    if (abort) abort.abort();
    const pair = await linkSettings();
    if (!pair) { linkState("off"); if (be.remote || !started) await useBackend(localBackend); started = true; return; }
    me = me || await linkIdentity();
    link = vocLink(pair.code.trim(), me, pair.port);
    let app;
    try { app = await link.ping(); }
    catch (e) {
      linkState(e.link);
      if (!be.remote || be.offline || !started) await useBackend(offlineBackend(STATUS[e.link] || STATUS.error));
      started = true;
      retry = setTimeout(connect, 4000);
      return;
    }
    if (app.api !== VOC_LINK.api) { linkState("update", app); await useBackend(offlineBackend("Update needed")); started = true; retry = setTimeout(connect, 30000); return; }
    const l = link, ctl = abort = new AbortController();
    await useBackend({
      remote: true,
      get: k => l.get(k), set: o => l.set(o), remove: k => l.remove(k), send: m => l.send(m), open: url => l.open(url),
    });
    linkState("on", app);
    started = true;
    l.events(onStore, ctl.signal).catch(() => {}).then(() => {
      if (ctl.signal.aborted) return;
      // The app closed or restarted: say so and keep trying; the list shown stays until it is back.
      linkState("closed");
      retry = setTimeout(connect, 2000);
    });
  }
  $("appCode").addEventListener("change", async () => {
    const code = $("appCode").value.trim(), pair = (await linkSettings()) || {};
    await chrome.storage.local.set({ appLink: code ? { ...pair, code } : null });
    connect();
  });
  chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.appLink) connect(); });
  linkSettings().then(p => { $("appCode").value = p ? p.code : ""; });
  linkIdentity().then(i => { $("version").textContent = `Extension ${i.version} · ${shortId(i.id)}`; });
  window.vocConnect = connect;
}

(async () => {
  setMode(location.hash.slice(1));
  if (desktop) await useBackend(localBackend); else await window.vocConnect();
  // Just reloaded into a newer version (see checkForUpdate in background.js).
  const { updated } = await chrome.storage.local.get("updated");
  if (updated) { say(`Updated to ${updated.to}`, "ok"); chrome.storage.local.remove("updated"); }
})();

// The Prepare for AI page: picks the data (grabbed in the extension and/or CSV files), runs prepare() from
// lib/prepare.js on every change, and offers the result to copy or download. Also works opened as a plain file,
// without the extension, for CSVs.

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
const plural = (n, word) => `${Number(n).toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const fmt = n => Number(n).toLocaleString();
const today = () => new Date().toISOString().slice(0, 10);
const hasExt = typeof chrome !== "undefined" && !!(chrome.storage && chrome.storage.local);
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const recall = k => { try { return localStorage.getItem(k); } catch { return null; } };

document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400..700&display=swap" }));

function say(msg, kind) { $("status").textContent = msg; $("status").className = kind || ""; }

let opts = { ...DEFAULT_PREP, include: { ...DEFAULT_PREP.include } };
try { const saved = JSON.parse(recall("prep") || "{}"); opts = { ...opts, ...saved, include: { ...opts.include, ...(saved.include || {}) } }; } catch {}
let extItems = [];                   // { key, platform, title, n, rows }
let skipped = new Set(JSON.parse(recall("prepSkip") || "[]"));
let fileSets = [];                   // { name, kind, rows }
let result = null;

// ---------- data ----------

const platformOfKey = k => k.startsWith("yt_") ? "youtube" : k.startsWith("amz_") ? "amazon" : k.startsWith("tt_") ? "tiktok" : k.startsWith("tp_") ? "trustpilot" : "reddit";

async function loadExtension() {
  if (!hasExt) { $("extSources").innerHTML = `<p class="hint" style="margin-top:0">Opened without the extension: drop CSV files to begin.</p>`; $("tabs").hidden = true; return; }
  const all = await chrome.storage.local.get(null);
  const order = new Map((all.jobs || []).map((j, i) => [storeKey(j), i]));
  extItems = Object.entries(all).filter(([k]) => k.startsWith("d:")).map(([k, v]) => {
    const key = k.slice(2), platform = platformOfKey(key), t = unpackThread(v), s = threadSummary(platform, t);
    return { key, platform, title: s.title, n: s.items, rows: unifiedFromLean(platform, buildRows(platform, t, "lean")) };
  }).sort((a, b) => (order.get(a.key) ?? 1e9) - (order.get(b.key) ?? 1e9));
  renderSources();
}

function renderSources() {
  if (!hasExt) return;
  if (!extItems.length) { $("extSources").innerHTML = `<p class="hint" style="margin-top:0">Nothing grabbed in the extension yet. <a href="app.html">Collect</a> some, or drop CSV files.</p>`; return; }
  const on = extItems.filter(i => !skipped.has(i.key)).length;
  $("extSources").innerHTML = `<div class="row"><b style="font-size:14px">Grabbed in the extension</b><span class="muted" style="font-size:13px">${on} of ${extItems.length} sources</span><span class="spacer"></span>` +
    `<button class="linkbtn" data-all="1">All</button><button class="linkbtn" data-all="0">None</button></div>` +
    PLATFORMS.filter(p => extItems.some(i => i.platform === p)).map(p =>
      `<div class="group" data-p="${p}"><div class="ghead"><span class="pdot"></span><span class="name">${NAMES[p]}</span></div><ul class="list">` +
      extItems.filter(i => i.platform === p).map(i =>
        `<li><label class="check title"><input type="checkbox" data-src="${esc(i.key)}"${skipped.has(i.key) ? "" : " checked"}> ${esc(i.title || i.key)}</label>` +
        `<span class="count">${plural(i.n, ITEM_NOUN[p])}</span></li>`).join("") + "</ul></div>").join("");
}

$("extSources").addEventListener("change", e => {
  const k = e.target.dataset.src;
  if (k == null) return;
  e.target.checked ? skipped.delete(k) : skipped.add(k);
  remember("prepSkip", JSON.stringify([...skipped]));
  renderSources();
  update();
});
$("extSources").addEventListener("click", e => {
  const a = e.target.dataset.all;
  if (a == null) return;
  skipped = a === "1" ? new Set() : new Set(extItems.map(i => i.key));
  remember("prepSkip", JSON.stringify([...skipped]));
  renderSources();
  update();
});

async function addFiles(list) {
  const errors = [];
  for (const f of list) {
    try {
      const r = rowsFromCsv(await f.text(), f.name);
      fileSets = fileSets.filter(x => x.name !== f.name).concat({ name: f.name, ...r });
    } catch (e) { errors.push(e.message); }
  }
  say(errors.length ? errors.join(" ") : `${plural(list.length, "file")} added.`, errors.length ? "err" : "ok");
  renderFiles();
  update();
}

function renderFiles() {
  const kinds = { combined: "combined CSV", generic: "best guess", reddit: "Reddit", youtube: "YouTube", amazon: "Amazon", tiktok: "TikTok", trustpilot: "Trustpilot" };
  $("fileList").innerHTML = fileSets.map((f, i) =>
    `<li data-s="done"><span class="dot"></span><span class="title">${esc(f.name)}</span><span class="count">${plural(f.rows.length, "row")} · ${kinds[f.kind] || f.kind}</span>` +
    `<button class="x" data-drop="${i}" aria-label="Remove ${esc(f.name)}" title="Remove">&times;</button></li>`).join("");
}
$("fileList").addEventListener("click", e => {
  const i = e.target.dataset.drop;
  if (i == null) return;
  fileSets.splice(Number(i), 1);
  renderFiles();
  update();
});
$("drop").addEventListener("click", () => $("file").click());
$("drop").addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("file").click(); } });
$("file").addEventListener("change", () => { addFiles([...$("file").files]); $("file").value = ""; });
for (const ev of ["dragenter", "dragover"]) document.addEventListener(ev, e => { e.preventDefault(); $("drop").classList.add("over"); });
document.addEventListener("dragleave", e => { if (!e.relatedTarget) $("drop").classList.remove("over"); });
document.addEventListener("drop", e => { e.preventDefault(); $("drop").classList.remove("over"); addFiles([...e.dataTransfer.files].filter(f => /\.(csv|txt)$/i.test(f.name) || f.type === "text/csv")); });

const allRows = () => [...extItems.filter(i => !skipped.has(i.key)).flatMap(i => i.rows), ...fileSets.flatMap(f => f.rows)];

// ---------- options ----------

function getPath(o, path) { return path.split(".").reduce((x, k) => x && x[k], o); }
function setPath(o, path, v) { const ks = path.split("."), last = ks.pop(); ks.reduce((x, k) => x[k], o)[last] = v; }

function fillControls() {
  $("budget").innerHTML = BUDGETS.map(b => `<option value="${b.id}">${b.label}</option>`).join("") + `<option value="custom">Custom</option>`;
  $("promptId").innerHTML = Object.entries(PROMPTS).map(([id, p]) => `<option value="${id}">${p.label}</option>`).join("");
  for (const el of document.querySelectorAll("[data-prep]")) {
    const v = getPath(opts, el.dataset.prep);
    if (el.type === "checkbox") el.checked = !!v; else el.value = v ?? "";
  }
  for (const el of document.querySelectorAll("[data-rating]")) el.checked = opts.ratings.includes(Number(el.dataset.rating));
  for (const el of document.querySelectorAll('[name="overflow"]')) el.checked = el.value === opts.overflow;
  $("prompt").value = opts.prompt || PROMPTS[opts.promptId]?.text || PROMPTS.voc.text;
  showCustom();
}
function showCustom() { const c = opts.budget === "custom"; $("customTokens").hidden = !c; $("customLab").hidden = !c; }

function readControls(e) {
  for (const el of document.querySelectorAll("[data-prep]")) {
    let v = el.type === "checkbox" ? el.checked : el.value;
    if (el.type === "number") v = el.value === "" ? 0 : Math.max(0, Number(el.value) || 0);
    setPath(opts, el.dataset.prep, v);
  }
  opts.ratings = [...document.querySelectorAll("[data-rating]")].filter(el => el.checked).map(el => Number(el.dataset.rating));
  opts.overflow = document.querySelector('[name="overflow"]:checked')?.value || "balanced";
  if (e && e.target.id === "promptId") { opts.prompt = ""; $("prompt").value = PROMPTS[opts.promptId].text; }
  else if (e && e.target.id === "prompt") opts.prompt = $("prompt").value === PROMPTS[opts.promptId].text ? "" : $("prompt").value;
  remember("prep", JSON.stringify(opts));
  showCustom();
}

for (const id of ["filters", "fitPanel"]) {
  $(id).addEventListener("input", e => { readControls(e); update(); });
  $(id).addEventListener("change", e => { if (e.target.type === "radio" || e.target.tagName === "SELECT") { readControls(e); update(); } });
}
$("resetPrompt").addEventListener("click", () => { opts.prompt = ""; $("prompt").value = PROMPTS[opts.promptId].text; remember("prep", JSON.stringify(opts)); update(); });

// ---------- result ----------

const REASONS = {
  type: "type not included", lowSignal: "bots, deleted or emoji-only", rating: "star rating", short: "too short", likes: "too few likes",
  date: "outside the dates", keywords: "keywords", duplicates: "repeats merged", budget: "left out to fit",
};
const SHADES = { 1: 100, 2: 82, 3: 64, 4: 46, 5: 30 };

let timer = 0;
function update() { clearTimeout(timer); timer = setTimeout(compute, 200); }

function compute() {
  const rows = allRows();
  $("rowCount").textContent = fmt(rows.length);
  const empty = !rows.length;
  for (const id of ["csv", "saveAll", "copy1"]) $(id).disabled = empty;
  if (empty) {
    result = null;
    $("funnel").innerHTML = `<p class="empty" style="grid-column:1/-1">Pick some grabbed data or drop CSV files above.</p>`;
    for (const id of ["reasons", "bars", "parts", "preview"]) $(id).innerHTML = "";
    $("warn").textContent = "";
    return;
  }
  const t0 = performance.now();
  result = prepare(rows, opts);
  const r = result, b = BUDGETS.find(x => x.id === opts.budget);
  const context = opts.budget === "custom" ? r.budget * 1.3 : b.context;
  const filtered = r.considered - Object.entries(r.removed).filter(([k]) => k !== "budget").reduce((s, [, n]) => s + n, 0);
  $("funnel").innerHTML =
    `<div class="stat"><div class="v">${fmt(r.considered)}</div><div class="k">comments and reviews</div></div>` +
    `<div class="stat"><div class="v">${fmt(filtered)}</div><div class="k">after filters</div></div>` +
    `<div class="stat${r.totalTokens > context ? " over" : ""}"><div class="v">${fmt(r.kept.length)}</div><div class="k">in the output, about ${fmt(Math.round(r.totalTokens / 1000))}K tokens${r.parts.length > 1 ? ` in ${r.parts.length} parts` : ""}</div></div>`;
  $("reasons").innerHTML = Object.entries(r.removed).filter(([, n]) => n).map(([k, n]) => `<li>${fmt(n)} ${REASONS[k]}</li>`).join("");
  const max = Math.max(...Object.values(r.breakdown).map(x => x.total));
  $("bars").innerHTML = Object.entries(r.breakdown).map(([p, x]) => {
    const segs = ["1", "2", "3", "4", "5", "unrated"].filter(s => x.ratings[s]).map(s =>
      `<span title="${s === "unrated" ? "unrated" : s + "★"}: ${fmt(x.ratings[s])}" style="width:${(x.ratings[s] / max) * 100}%;${s === "unrated" ? "" : `background:color-mix(in srgb, var(--c) ${SHADES[s]}%, var(--sunken))`}"></span>`).join("");
    const detail = ["1", "2", "3", "4", "5"].filter(s => x.ratings[s]).map(s => `${s}★ ${fmt(x.ratings[s])}`).join(" · ");
    return `<div class="bar" data-p="${p}" title="${detail}"><span>${esc(NAMES[p] || p)}</span><span class="lane">${segs}</span><span class="n">${fmt(x.total)}</span></div>`;
  }).join("");
  $("warn").textContent = r.parts.length > 1 && r.totalTokens > context
    ? `All ${r.parts.length} parts together are more than this chat can hold at once, so it may lose the first parts. Pick Balanced sample, or a long-context chat.`
    : r.totalTokens > context ? "This is more than the chat can hold. Tighten the filters or pick a smaller size." : "";
  $("parts").innerHTML = r.parts.length > 1 ? r.parts.map((_, i) =>
    `<li><span class="t">Part ${i + 1} of ${r.parts.length}</span><span class="muted">about ${fmt(Math.round(r.tokens[i] / 1000))}K tokens</span>` +
    `<button class="btn small" data-copy="${i}">Copy</button></li>`).join("") : "";
  $("copy1").textContent = r.parts.length > 1 ? "Copy part 1" : "Copy for AI";
  $("saveAll").textContent = r.parts.length > 1 ? `Download ${r.parts.length} .md files` : "Download .md";
  const lines = r.parts[0].split("\n");
  $("preview").textContent = lines.slice(0, 120).join("\n") + (lines.length > 120 ? `\n\n… ${fmt(lines.length - 120)} more lines${r.parts.length > 1 ? " in this part" : ""}` : "");
  if (performance.now() - t0 > 1500) say(`That took ${((performance.now() - t0) / 1000).toFixed(1)} s with ${fmt(rows.length)} rows.`);
}

async function copyPart(i) {
  try {
    await navigator.clipboard.writeText(result.parts[i]);
    say(`Copied${result.parts.length > 1 ? ` part ${i + 1} of ${result.parts.length}` : ""} (about ${fmt(Math.round(result.tokens[i] / 1000))}K tokens). Paste it into a new chat.`, "ok");
  } catch { say("Copy was blocked. Use Download .md and attach or paste the file instead.", "err"); }
}

async function save(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  if (hasExt && chrome.downloads) await chrome.downloads.download({ url, filename: name, conflictAction: "uniquify" });
  else { const a = Object.assign(document.createElement("a"), { href: url, download: name }); document.body.append(a); a.click(); a.remove(); }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$("parts").addEventListener("click", e => { const i = e.target.dataset.copy; if (i != null) copyPart(Number(i)); });
$("copy1").addEventListener("click", () => copyPart(0));
$("saveAll").addEventListener("click", async () => {
  const n = result.parts.length;
  for (let i = 0; i < n; i++) await save(`ai-dataset_${today()}${n > 1 ? `_part${i + 1}-of-${n}` : ""}.md`, result.parts[i], "text/markdown;charset=utf-8");
  say(`Downloaded ${plural(n, "file")}.`, "ok");
});
$("csv").addEventListener("click", () => {
  save(`ai-dataset_${today()}.csv`, toCsv(result.csvRows, ["Item_ID", "Times_posted", ...UNIFIED_COLUMNS]), "text/csv;charset=utf-8");
  say(`Downloaded the ${plural(result.kept.length, "row")} in the output as a CSV (Item_ID matches the IDs the AI cites).`, "ok");
});

if (hasExt) chrome.storage.onChanged.addListener((ch, area) => {
  if (area === "local" && Object.keys(ch).some(k => k.startsWith("d:"))) { clearTimeout(loadExtension.t); loadExtension.t = setTimeout(() => loadExtension().then(update), 2000); }
});

(async () => {
  fillControls();
  await loadExtension();
  compute();
})();

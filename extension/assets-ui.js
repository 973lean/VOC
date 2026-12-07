// The Amazon Assets Downloader page's own part (the links, Grab controls and settings are app.js's): what was grabbed
// (a strip of photos and a table per product), downloading every photo, video and review into folders, and the Notion
// page, sent through the Notion API or copied to paste in. Runs in the app page after app.js, whose helpers it uses.

const NOTION_API = "https://api.notion.com/v1";
const NOTION_VERSION = "2022-06-28";
const UPLOAD_MAX = 20 * 1024 * 1024;   // Notion takes files up to 20 MB in one request (free workspaces: 5 MB)
const THUMBS = 24;

let products = [];       // what this page grabbed: [{ job, t }]
let dl = null, ns = null; // the download / the Notion send going on: { stopped, ... }

const stopErr = () => Object.assign(new Error("Stopped"), { stopped: true });
const thumbUrl = u => /media-amazon\.com/.test(u) ? u.replace(/\.(jpe?g|png|webp)$/i, "._SL160_.$1") : u;

async function loadProducts() {
  const list = mine(ASSETS), keys = list.map(j => "d:" + storeKey(j));
  const got = await chrome.storage.local.get(keys);
  return list.map((job, i) => ({ job, t: got[keys[i]] && unpackThread(got[keys[i]]) })).filter(x => x.t && x.t.reviews && x.t.reviews.size);
}

async function renderAssets() {
  if (mode !== ASSETS) return;
  const got = await loadProducts();
  if (mode !== ASSETS) return;
  products = got;
  const each = products.map(x => ({ ...x, a: assetsOf(x.t) }));
  const photos = each.flatMap(x => x.a.photos), videos = each.reduce((n, x) => n + x.a.videos.length, 0);
  const reviews = products.reduce((n, x) => n + x.t.reviews.size, 0);
  $("assetCount").textContent = (photos.length + videos).toLocaleString();
  $("assetSummary").textContent = !products.length ? "Nothing grabbed yet. Paste product links above and press Grab all."
    : `${plural(products.length, "product")} · ${plural(reviews, "review")} · ${plural(photos.length, "photo")} · ${plural(videos, "video")}`;
  $("thumbs").innerHTML = photos.slice(0, THUMBS).map(a =>
    `<a href="${esc(a.review.link || a.url)}" target="_blank" rel="noopener" title="${esc(`${starLine(a.review.rating)} ${a.review.title || ""}`)}">` +
    `<img src="${esc(thumbUrl(a.url))}" alt="" loading="lazy" referrerpolicy="no-referrer"></a>`).join("") +
    (photos.length > THUMBS ? `<a class="more" href="#" aria-disabled="true">+${(photos.length - THUMBS).toLocaleString()}</a>` : "");
  $("assetTable").innerHTML = products.length > 1 ? `<table class="sumtable"><tr><th>Product</th><th>Reviews</th><th>Photos</th><th>Videos</th></tr>` +
    each.map(x => `<tr><td>${esc((x.t.product.title || x.t.product.asin).slice(0, 70))}</td><td class="n">${x.t.reviews.size}</td><td class="n">${x.a.photos.length}</td><td class="n">${x.a.videos.length}</td></tr>`).join("") +
    "</table>" : "";
  setBusy();
}

function setBusy() {
  const none = !products.length;
  $("assetsDownload").disabled = none || !!dl;
  $("assetsStop").hidden = !dl;
  $("notionSend").disabled = none || !!ns;
  $("notionCopy").disabled = none;
  $("notionStop").hidden = !ns;
}

$("thumbs").addEventListener("click", e => { if (e.target.closest(".more")) e.preventDefault(); });

// ---------- downloading ----------

// Downloads still going: id -> called with true (saved) or false (failed) when Chrome finishes it.
const pending = new Map();
chrome.downloads.onChanged.addListener(d => {
  const done = pending.get(d.id), s = d.state && d.state.current;
  if (!done || (s !== "complete" && s !== "interrupted")) return;
  pending.delete(d.id);
  done(s === "complete");
});

// Saves url as filename (a path under Downloads) and waits until Chrome has it. Resolves true or false.
async function save(url, filename) {
  let id;
  try { id = await chrome.downloads.download({ url, filename, conflictAction: "overwrite", saveAs: false }); }
  catch { return false; }
  if (dl) dl.ids.add(id);
  const ok = await new Promise(resolve => {
    pending.set(id, resolve);
    // It may have finished before we started listening.
    chrome.downloads.search({ id }).then(([d]) => {
      if (d && pending.has(id) && (d.state === "complete" || d.state === "interrupted")) { pending.delete(id); resolve(d.state === "complete"); }
    });
  });
  if (dl) dl.ids.delete(id);
  return ok;
}
async function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  try { return await save(url, filename); } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
}

async function getOk(url, how = "arrayBuffer") {
  const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r[how]();
}

// A streamed video (an .m3u8 playlist): fetches its best stream's pieces and joins them into one file
// (.mp4 for fragmented MP4 streams, .ts otherwise, which VLC and most editors open).
async function stitchStream(url, stop) {
  let base = url, pl = parseM3u8(await getOk(url, "text"), url);
  if (pl.variant) { base = pl.variant; pl = parseM3u8(await getOk(base, "text"), base); }
  if (pl.encrypted || !pl.segments || !pl.segments.length) throw new Error("This stream can't be saved");
  const segs = [...new Set(pl.segments)];
  const mp4 = !!pl.init || segs.every(s => /\.(mp4|m4s|m4v)(\?|$)/i.test(s));
  const parts = [];
  if (pl.init && !segs.includes(pl.init)) parts.push(await getOk(pl.init));
  for (const s of segs) { if (stop()) throw stopErr(); parts.push(await getOk(s)); }
  return { blob: new Blob(parts, { type: mp4 ? "video/mp4" : "video/mp2t" }), ext: mp4 ? "mp4" : "ts" };
}

// Runs tasks n at a time.
async function pool(tasks, n) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, async () => {
    while (next < tasks.length) { const t = tasks[next++]; await t(); }
  }));
}

const folderBase = () => typedName() || `amazon-assets_${today()}`;

$("assetsDownload").addEventListener("click", async () => {
  await renderAssets();
  if (!products.length || dl) return;
  const base = folderBase(), when = today();
  dl = { stopped: false, ids: new Set() };
  setBusy();
  const plan = products.map(x => ({ ...x, a: assetsOf(x.t), dir: `${base}/${productFolder(x.t)}` }));
  const total = plan.reduce((n, x) => n + x.a.photos.length + x.a.videos.length + (x.t.product.image ? 1 : 0) + 2, 0);
  let done = 0, failed = 0, photos = 0, videos = 0;
  const tick = () => {
    done++;
    $("dlMsg").textContent = `Saving ${done.toLocaleString()} of ${plural(total, "file")}${failed ? ` · ${failed} failed` : ""}`;
    $("dlFill").style.width = `${(done / total) * 100}%`;
  };
  $("dlMsg").textContent = `Saving ${plural(total, "file")} to Downloads/${base}/`;
  try {
    for (const x of plan) {
      if (dl.stopped) break;
      const saved = new Map(), missed = [];
      const tasks = [];
      if (x.t.product.image) tasks.push(async () => { await save(x.t.product.image, `${x.dir}/product.${(x.t.product.image.match(/\.(jpe?g|png|webp)(\?|$)/i) || [, "jpg"])[1]}`); tick(); });
      for (const a of x.a.photos) tasks.push(async () => {
        if (dl.stopped) return;
        if (await save(a.url, `${x.dir}/${a.file}`)) { saved.set(a.url, a.file); photos++; } else { failed++; missed.push(a.url); }
        tick();
      });
      for (const a of x.a.videos) tasks.push(async () => {
        if (dl.stopped) return;
        let ok = false, file = a.file;
        if (!a.stream) ok = await save(a.url, `${x.dir}/${file}`);
        else {
          try {
            const s = await stitchStream(a.url, () => dl.stopped);
            file = a.file.replace(/\.\w+$/, "." + s.ext);
            ok = await saveBlob(s.blob, `${x.dir}/${file}`);
          } catch (e) { if (e.stopped) return; }
        }
        if (ok) { saved.set(a.url, file); videos++; } else { failed++; missed.push(a.url); }
        tick();
      });
      await pool(tasks, 4);
      if (dl.stopped) break;
      await saveBlob(new Blob([assetsMarkdown(x.t, saved, when)], { type: "text/markdown" }), `${x.dir}/reviews.md`); tick();
      await saveBlob(new Blob([toCsv(buildRows(ASSETS, x.t, "lean"), COLUMN_SETS.assets.lean)], { type: "text/csv" }), `${x.dir}/reviews.csv`); tick();
      if (missed.length) await saveBlob(new Blob([`These couldn't be saved; they're the originals on Amazon:\r\n\r\n${missed.join("\r\n")}\r\n`], { type: "text/plain" }), `${x.dir}/not saved.txt`);
    }
  } finally {
    const stopped = dl.stopped;
    dl = null;
    setBusy();
    $("dlFill").style.width = stopped ? "0" : "100%";
    $("dlMsg").textContent = "";
    say(`${stopped ? "Stopped. Saved" : "Saved"} ${plural(photos, "photo")} and ${plural(videos, "video")} with the reviews to Downloads/${base}/` +
      (failed ? `. ${failed} couldn't be saved (listed in "not saved.txt").` : "."), failed || stopped ? "" : "ok");
  }
});

$("assetsStop").addEventListener("click", async () => {
  if (!dl) return;
  dl.stopped = true;
  for (const id of dl.ids) { try { await chrome.downloads.cancel(id); } catch {} }
});

// ---------- Notion ----------

const notionSettings = () => ({ token: $("notionToken").value.trim(), parent: $("notionParent").value.trim() });
chrome.storage.local.get("notion").then(({ notion }) => {
  if (!notion) return;
  $("notionToken").value = notion.token || "";
  $("notionParent").value = notion.parent || "";
});
for (const id of ["notionToken", "notionParent"]) $(id).addEventListener("input", () => chrome.storage.local.set({ notion: notionSettings() }));

// One Notion API call, at most about three a second (Notion's limit), waiting and retrying when Notion is busy.
let notionLast = 0;
async function notion(path, { method = "POST", body, form, token } = {}) {
  for (let attempt = 0; ; attempt++) {
    const wait = notionLast + 350 - Date.now();
    notionLast = Math.max(Date.now(), notionLast + 350);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    let res;
    try {
      res = await fetch(NOTION_API + path, {
        method, body: form || (body ? JSON.stringify(body) : undefined),
        headers: { Authorization: `Bearer ${token}`, "Notion-Version": NOTION_VERSION, ...(form ? {} : { "Content-Type": "application/json" }) },
      });
    } catch {
      if (attempt < 3) { await new Promise(r => setTimeout(r, 2000 * (attempt + 1))); continue; }
      throw new Error("Couldn't reach Notion. Check your connection and try again.");
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await new Promise(r => setTimeout(r, (Number(res.headers.get("Retry-After")) || 2 ** attempt) * 1000));
      continue;
    }
    const j = await res.json().catch(() => ({}));
    if (res.ok) return j;
    throw Object.assign(new Error(j.message || `Notion answered ${res.status}`), { status: res.status, code: j.code });
  }
}

const notionHelp = e =>
  e.status === 401 ? "Notion didn't accept the integration secret. Copy it again from notion.so/profile/integrations."
  : e.status === 404 || e.code === "object_not_found" ? "Notion can't see that page. On the page, open ··· > Connections and add your integration, then try again."
  : e.status === 403 ? "The integration isn't allowed to add pages there. Give it Insert content in notion.so/profile/integrations."
  : `Notion said: ${e.message}`;

// Where the pages go: a page, or a database (each product becomes a row, titled in its title column).
async function notionParent(id, token) {
  try { await notion(`/pages/${id}`, { method: "GET", token }); return { parent: { page_id: id }, titleKey: "title" }; }
  catch (e) {
    if (e.status === 401) throw e;
    try {
      const db = await notion(`/databases/${id}`, { method: "GET", token });
      const key = Object.keys(db.properties || {}).find(k => db.properties[k].type === "title") || "Name";
      return { parent: { database_id: id }, titleKey: key };
    } catch { throw e; }
  }
}

const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };

// Puts one photo or video into Notion: fetches it from Amazon and uploads it. Returns its upload id, or "" when it's
// too big or can't be fetched (it is then shown from Amazon instead).
async function uploadOne(a, token) {
  if (a.stream) return "";
  const blob = await getOk(a.url, "blob").catch(() => null);
  if (!blob || blob.size > UPLOAD_MAX) return "";
  const name = a.file.split("/").pop(), type = MIME[name.split(".").pop()] || blob.type || "application/octet-stream";
  const up = await notion("/file_uploads", { body: { filename: name, content_type: type }, token });
  const form = new FormData();
  form.append("file", new File([blob], name, { type }));
  await notion(`/file_uploads/${up.id}/send`, { form, token });
  return up.id;
}

// Adds blocks under a page or block, in the batches Notion takes, then each block's own children under it.
async function appendBlocks(parentId, blocks, token, onBlocks) {
  for (const chunk of notionChunks(blocks)) {
    if (ns.stopped) throw stopErr();
    const r = await notion(`/blocks/${parentId}/children`, { method: "PATCH", body: { children: chunk.blocks }, token });
    onBlocks(chunk.blocks.length);
    for (let i = 0; i < chunk.later.length; i++)
      if (chunk.later[i].length) await appendBlocks(r.results[i].id, chunk.later[i], token, onBlocks);
  }
}

$("notionSend").addEventListener("click", async () => {
  await renderAssets();
  if (!products.length || ns) return;
  const { token, parent } = notionSettings(), id = notionId(parent);
  if (!token) return say("Paste your Notion integration secret first (the i above says where to get it).", "err");
  if (!id) return say("Paste the link of the Notion page to put the product pages under.", "err");
  ns = { stopped: false };
  setBusy();
  const msg = t => { $("notionMsg").textContent = t; };
  const made = [], when = today();
  let uploadFails = 0, uploads = 0;
  try {
    msg("Checking the Notion page…");
    const where = await notionParent(id, token);
    for (const [n, x] of products.entries()) {
      if (ns.stopped) break;
      const name = `${products.length > 1 ? `Product ${n + 1} of ${products.length}: ` : ""}${(x.t.product.title || x.t.product.asin).slice(0, 50)}`;
      const media = new Map();
      if (options.assets.uploads) {
        const { photos, videos } = assetsOf(x.t), all = [...photos, ...videos];
        let i = 0;
        await pool(all.map(a => async () => {
          if (ns.stopped || uploadFails >= 5) return;
          try { const up = await uploadOne(a, token); if (up) { media.set(a.url, up); uploads++; } }
          catch (e) { if (e.status === 401) throw e; uploadFails++; }
          msg(`${name}: uploading photos and videos, ${++i} of ${all.length}`);
        }), 2);
      }
      if (ns.stopped) break;
      const page = notionPage(x.t, media, when);
      msg(`${name}: making the page`);
      const created = await notion("/pages", {
        token, body: {
          parent: where.parent, icon: page.icon, ...(page.cover ? { cover: page.cover } : {}),
          properties: { [where.titleKey]: { title: richText(page.title) } },
        },
      });
      made.push({ title: page.title, url: created.url });
      let blocks = 0;
      await appendBlocks(created.id, page.children, token, k => { blocks += k; msg(`${name}: building the page (${blocks.toLocaleString()} blocks)`); });
    }
    const links = made.map(m => `<a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.title.slice(0, 60))}</a>`).join(" · ");
    $("notionMsg").innerHTML = (ns.stopped ? "Stopped. " : "") + (made.length ? `Sent to Notion: ${links}` : "") +
      (uploadFails >= 5 ? ". Notion refused the uploads (free workspaces take files up to 5 MB), so photos and videos are shown from Amazon." : uploadFails ? `. ${plural(uploadFails, "file")} couldn't be uploaded and ${uploadFails === 1 ? "is" : "are"} shown from Amazon.` : "");
    if (!ns.stopped) say(`Made ${plural(made.length, "Notion page")}${uploads ? ` with ${plural(uploads, "uploaded file")}` : ""}.`, "ok");
  } catch (e) {
    if (e.stopped) msg("Stopped." + (made.length ? " The pages made so far are in Notion." : ""));
    else { msg(""); say(e.status || e.code ? notionHelp(e) : e.message, "err"); }
  } finally {
    ns = null;
    setBusy();
  }
});
$("notionStop").addEventListener("click", () => { if (ns) ns.stopped = true; });

// No setup: the same page as HTML on the clipboard, for pasting into any Notion page (photos shown from Amazon).
$("notionCopy").addEventListener("click", async () => {
  await renderAssets();
  if (!products.length) return;
  const when = today(), ts = products.map(x => x.t);
  try {
    await navigator.clipboard.write([new ClipboardItem({
      "text/html": new Blob([assetsHtml(ts, when)], { type: "text/html" }),
      "text/plain": new Blob([ts.map(t => assetsMarkdown(t, new Map(), when)).join("\n\n---\n\n")], { type: "text/plain" }),
    })]);
    say(`Copied ${plural(products.length, "product")}. Paste it into a Notion page (Ctrl+V).`, "ok");
  } catch { say("Couldn't copy. Click on this page first, then try again.", "err"); }
});

if (mode === ASSETS) renderAssets();

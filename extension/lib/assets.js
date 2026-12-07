// Amazon Assets: what one grabbed product (its reviews and their customer photos and videos) becomes. File names and
// folders for the download, a Markdown page (reviews.md), HTML to paste into Notion, and the blocks the Notion API
// builds a page from. Pure functions (no browser APIs): used by the app page and the Node tests. Needs lib/core.js.

// In Node (the tests) core.js's helpers aren't globals yet.
if (typeof module !== "undefined" && typeof amzDate === "undefined") Object.assign(globalThis, require("./core.js"));

const ASSETS_SOURCE = "comments-to-csv/assets";
const NOTION_TEXT_MAX = 2000;   // characters in one Notion rich-text object
const NOTION_RICH_MAX = 100;    // rich-text objects in one block
const GALLERY_COLUMNS = 3;      // photos per row in the Notion gallery

const starLine = n => { const k = Math.max(0, Math.min(5, Math.round(Number(n) || 0))); return "★".repeat(k) + "☆".repeat(5 - k); };
const htmlEsc = s => String(s ?? "").replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

// A file or folder name that is safe on Windows, macOS and in Chrome's downloads (no reserved characters, no
// leading dots, not too long).
function safeName(s, max = 60) {
  const out = String(s || "").replace(/[\u0000-\u001f\\/:*?"<>|~]+/g, " ").replace(/\s+/g, " ").trim()
    .slice(0, max).replace(/^[.\s]+|[.\s]+$/g, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(out) ? "_" + out : out;
}

// One folder per product: "Hydrating Face Cream 50ml (B0TEST0001)".
function productFolder(t) {
  const p = t.product || {};
  return safeName(`${safeName(p.title, 50) || "Product"} (${p.asin || "unknown"})`, 70);
}

const extOf = (url, fallback) => ((String(url).split(/[?#]/)[0].match(/\.([a-z0-9]{2,4})$/i) || [])[1] || fallback).toLowerCase().replace("jpeg", "jpg");

// The reviews in reading order: by star level (5 first), then most helpful, keeping Amazon's order otherwise.
function orderedReviews(t) {
  return [...t.reviews.values()].map((r, i) => ({ r, i }))
    .sort((a, b) => (Math.round(b.r.rating || 0) - Math.round(a.r.rating || 0)) || ((Number(b.r.helpful) || 0) - (Number(a.r.helpful) || 0)) || a.i - b.i)
    .map(x => x.r);
}

// Every customer photo and video of a product, each with the review it came from and the path it is saved under
// in the product's folder: photos/5star_R1ABC_1.jpg, videos/5star_R1ABC_1.mp4.
function assetsOf(t) {
  const photos = [], videos = [], seen = new Set();
  for (const r of orderedReviews(t)) {
    const tag = `${Math.round(r.rating || 0)}star_${safeName(r.id, 24).replace(/[^A-Za-z0-9_-]/g, "") || "review"}`;
    (r.images || []).forEach((url, n) => {
      if (seen.has(url)) return;
      seen.add(url);
      photos.push({ url, review: r, file: `photos/${tag}_${n + 1}.${extOf(url, "jpg")}` });
    });
    (r.videos || []).forEach((url, n) => {
      if (seen.has(url)) return;
      seen.add(url);
      const stream = /\.m3u8(\?|$)/i.test(url);
      videos.push({ url, review: r, stream, file: `videos/${tag}_${n + 1}.${stream ? "mp4" : extOf(url, "mp4")}` });
    });
  }
  return { photos, videos };
}

// "Jane D. · 2025-03-03 · Australia · Verified purchase · 12 found this helpful · Size: 50ml"
function reviewMeta(r) {
  const d = amzDate(r.date);
  return [r.author, d.time, d.country, r.verified ? "Verified purchase" : "",
    r.helpful ? `${Number(r.helpful).toLocaleString("en-US")} found this helpful` : "", r.variant].filter(Boolean).join(" · ");
}

function productLine(t) {
  const p = t.product;
  return [p.asin && `ASIN ${p.asin}`, p.host, p.rating !== "" && p.rating != null && `${p.rating} out of 5`,
    p.ratingCount && `${Number(p.ratingCount).toLocaleString("en-US")} ratings`].filter(Boolean).join(" · ");
}

function countsLine(t) {
  const { photos, videos } = assetsOf(t), n = t.reviews.size;
  const pl = (k, w) => `${k.toLocaleString("en-US")} ${w}${k === 1 ? "" : "s"}`;
  return [pl(n, "review"), pl(photos.length, "photo"), pl(videos.length, "video")].join(" · ");
}

const byStar = t => [5, 4, 3, 2, 1].map(s => ({ s, list: orderedReviews(t).filter(r => Math.round(r.rating || 0) === s) })).filter(g => g.list.length);
const mediaNote = r => [(r.images || []).length && `📷 ${r.images.length}`, (r.videos || []).length && `🎥 ${r.videos.length}`].filter(Boolean).join(" · ");

// ---------- reviews.md ----------

// A Markdown page for the product's folder. Photos and videos point at the files saved next to it (saved maps a
// photo's or video's address to the path it was saved under; anything not saved points at Amazon). Zip the folder
// and use Notion's Import > Markdown to get it into Notion with the photos.
function assetsMarkdown(t, saved = new Map(), when = "") {
  const p = t.product, { photos, videos } = assetsOf(t), out = [];
  const at = a => encodeURI(saved.get(a.url) || a.url);
  const line = s => String(s || "").replace(/\r?\n/g, " ").trim();
  out.push(`# ${line(p.title) || p.asin}`, "");
  out.push(`> ${productLine(t)}${p.asin ? ` · [View on Amazon](${amzProductUrl(p)})` : ""}`, "");
  out.push(`**${countsLine(t)}**${when ? ` · grabbed ${when}` : ""}`, "");
  if (photos.length) {
    out.push(`## Customer photos (${photos.length})`, "");
    for (const a of photos) out.push(`![${starLine(a.review.rating)} ${line(a.review.title).replace(/[[\]]/g, "")} (${line(a.review.author).replace(/[[\]]/g, "")})](${at(a)})`, "");
  }
  if (videos.length) {
    out.push(`## Customer videos (${videos.length})`, "");
    videos.forEach((a, i) => out.push(`- [Video ${i + 1}: ${starLine(a.review.rating)} ${line(a.review.title).replace(/[[\]]/g, "")}](${at(a)}) (${line(a.review.author)})`));
    out.push("");
  }
  out.push(`## Reviews (${t.reviews.size})`, "");
  for (const g of byStar(t)) {
    out.push(`### ${starLine(g.s)} ${g.s} star${g.s === 1 ? "" : "s"} (${g.list.length})`, "");
    for (const r of g.list) {
      out.push(`#### ${line(r.title) || "(no title)"}`, "");
      out.push(`*${reviewMeta(r)}*${r.link ? ` · [Open review](${r.link})` : ""}${mediaNote(r) ? ` · ${mediaNote(r)}` : ""}`, "");
      out.push(String(r.text || "").split(/\r?\n/).map(l => "> " + l).join("\n"), "");
    }
  }
  return out.join("\n");
}

// ---------- paste into Notion ----------

// HTML for the clipboard: pasted into a Notion page it becomes headings, quotes and image blocks (shown from Amazon).
function assetsHtml(products, when = "") {
  const parts = [];
  for (const t of products) {
    const p = t.product, { photos, videos } = assetsOf(t);
    parts.push(`<h1>${htmlEsc(p.title || p.asin)}</h1>`);
    parts.push(`<p>${htmlEsc(productLine(t))}${p.asin ? ` · <a href="${htmlEsc(amzProductUrl(p))}">View on Amazon</a>` : ""}</p>`);
    parts.push(`<p><strong>${htmlEsc(countsLine(t))}</strong>${when ? ` · grabbed ${htmlEsc(when)}` : ""}</p>`);
    if (photos.length) {
      parts.push(`<h2>Customer photos (${photos.length})</h2>`);
      for (const a of photos) parts.push(`<p><img src="${htmlEsc(a.url)}" alt="${htmlEsc(`${starLine(a.review.rating)} ${a.review.title || ""}`)}"></p>`);
    }
    if (videos.length) {
      parts.push(`<h2>Customer videos (${videos.length})</h2><ul>`);
      videos.forEach((a, i) => parts.push(`<li><a href="${htmlEsc(a.url)}">Video ${i + 1}: ${htmlEsc(starLine(a.review.rating))} ${htmlEsc(a.review.title || "")}</a> (${htmlEsc(a.review.author || "")})</li>`));
      parts.push("</ul>");
    }
    parts.push(`<h2>Reviews (${t.reviews.size})</h2>`);
    for (const g of byStar(t)) {
      parts.push(`<h3>${starLine(g.s)} ${g.s} star${g.s === 1 ? "" : "s"} (${g.list.length})</h3>`);
      for (const r of g.list) {
        parts.push(`<p><strong>${htmlEsc(r.title || "(no title)")}</strong><br><em>${htmlEsc(reviewMeta(r))}</em>` +
          `${r.link ? ` · <a href="${htmlEsc(r.link)}">Open review</a>` : ""}${mediaNote(r) ? ` · ${htmlEsc(mediaNote(r))}` : ""}</p>`);
        parts.push(`<blockquote>${htmlEsc(r.text || "").replace(/\r?\n/g, "<br>")}</blockquote>`);
      }
    }
  }
  return `<meta charset="utf-8">${parts.join("\n")}`;
}

// ---------- the Notion API ----------

// Rich text, split into Notion's 2,000-character pieces (and at most 100 of them).
function richText(text, { bold, italic, color, link } = {}) {
  const s = String(text ?? ""), out = [];
  for (let i = 0; i < s.length && out.length < NOTION_RICH_MAX; i += NOTION_TEXT_MAX) {
    const piece = { type: "text", text: { content: s.slice(i, i + NOTION_TEXT_MAX), ...(link ? { link: { url: link } } : {}) } };
    if (bold || italic || color) piece.annotations = { bold: !!bold, italic: !!italic, color: color || "default" };
    out.push(piece);
  }
  return out;
}
const block = (type, body, children) => ({ object: "block", type, [type]: body, ...(children && children.length ? { children } : {}) });
const para = (rich) => block("paragraph", { rich_text: rich });

// A photo or video as a Notion block: uploaded into Notion if media has an upload id for it, otherwise shown from
// Amazon. A video Notion can't play from its address (a streaming playlist) becomes a link instead.
function mediaBlock(kind, a, media, caption) {
  const id = media && media.get(a.url);
  if (id) return block(kind, { type: "file_upload", file_upload: { id }, caption });
  if (kind === "video" && a.stream) return para([...richText("▶ "), ...richText(`Video: ${starLine(a.review.rating)} ${a.review.title || ""}`.trim(), { link: a.url })]);
  return block(kind, { type: "external", external: { url: a.url }, caption });
}

const caption = r => [...richText(`${starLine(r.rating)} ${r.title || ""}`.trim(), r.link ? { link: r.link } : {}),
  ...richText(r.author ? ` · ${r.author}` : "", { color: "gray" })].filter(x => x.text.content);

// The Notion page for one product: { title, icon, cover, children }. Blocks may hold children deeper than Notion takes
// in one request (the star-level toggles): notionChunks and the sender add those afterwards.
// media maps a photo's or video's address to a Notion file upload id (when they were uploaded).
function notionPage(t, media = new Map(), when = "") {
  const p = t.product, { photos, videos } = assetsOf(t), children = [];
  children.push(block("callout", {
    icon: { type: "emoji", emoji: "🛒" }, color: "gray_background",
    rich_text: [...richText(productLine(t)), ...(p.asin ? [...richText(" · "), ...richText("View on Amazon", { link: amzProductUrl(p) })] : [])],
  }));
  children.push(para([...richText(countsLine(t), { bold: true }), ...richText(when ? ` · grabbed ${when}` : "", { color: "gray" })].filter(x => x.text.content)));
  children.push(block("table_of_contents", { color: "gray" }));
  if (photos.length) {
    children.push(block("heading_1", { rich_text: richText(`📸 Customer photos (${photos.length})`) }));
    for (let i = 0; i < photos.length; i += GALLERY_COLUMNS) {
      const row = photos.slice(i, i + GALLERY_COLUMNS);
      const imgs = row.map(a => mediaBlock("image", a, media, caption(a.review)));
      // A row needs two columns at least: pad a lone last photo with an empty column.
      while (imgs.length < 2) imgs.push(para([]));
      children.push(block("column_list", {}, imgs.map(img => block("column", {}, [img]))));
    }
  }
  if (videos.length) {
    children.push(block("heading_1", { rich_text: richText(`🎥 Customer videos (${videos.length})`) }));
    for (const a of videos) children.push(mediaBlock("video", a, media, caption(a.review)));
  }
  children.push(block("heading_1", { rich_text: richText(`💬 Reviews (${t.reviews.size})`) }));
  for (const g of byStar(t)) {
    const inner = [];
    for (const r of g.list) {
      inner.push(block("heading_3", { rich_text: richText(r.title || "(no title)") }));
      const note = mediaNote(r);
      inner.push(para([...richText(reviewMeta(r), { italic: true, color: "gray" }),
        ...(r.link ? [...richText(" · ", { color: "gray" }), ...richText("Open review", { link: r.link, color: "gray" })] : []),
        ...(note ? richText(` · ${note}`, { color: "gray" }) : [])].slice(0, NOTION_RICH_MAX)));
      inner.push(block("quote", { rich_text: richText(r.text || "") }));
    }
    children.push(block("heading_2", { rich_text: richText(`${starLine(g.s)} ${g.s} star${g.s === 1 ? "" : "s"} (${g.list.length})`), is_toggleable: true }, inner));
  }
  return {
    title: String(p.title || p.asin || "Amazon product").slice(0, NOTION_TEXT_MAX),
    icon: { type: "emoji", emoji: "📦" },
    cover: p.image ? { type: "external", external: { url: p.image } } : null,
    children,
  };
}

// Splits blocks into requests Notion accepts: at most 100 top-level blocks, about 900 blocks and 400 KB in all.
// A block's children are sent with it only where Notion requires it (a column list's columns); any other block's
// children are taken off and returned as "later", to be added under the block once it exists.
function notionChunks(blocks) {
  const count = b => 1 + (b.children || []).reduce((n, c) => n + count(c), 0);
  const chunks = [];
  let cur = [], n = 0, size = 0;
  for (const b of blocks) {
    const keep = b.type === "column_list";
    const sendable = keep ? b : { ...b, children: undefined };
    const later = keep ? [] : b.children || [];
    const c = count(sendable), z = JSON.stringify(sendable).length;
    if (cur.length && (cur.length >= 100 || n + c > 900 || size + z > 400000)) { chunks.push(cur); cur = []; n = 0; size = 0; }
    cur.push({ block: sendable, later });
    n += c; size += z;
  }
  if (cur.length) chunks.push(cur);
  return chunks.map(ch => ({ blocks: ch.map(x => { const o = { ...x.block }; if (!o.children) delete o.children; return o; }), later: ch.map(x => x.later) }));
}

// A Notion page link or ID -> the 32-character ID with dashes, or "".
function notionId(s) {
  const m = String(s || "").replace(/-/g, "").match(/([0-9a-f]{32})(?![0-9a-f])/i);
  if (!m) return "";
  const h = m[1].toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// The largest stream in an HLS master playlist, or the media segments (plus the fMP4 init segment) of a media
// playlist, as absolute addresses. { variant } | { init, segments, encrypted }
function parseM3u8(text, base) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean), abs = u => new URL(u, base).href;
  if (lines.some(l => l.startsWith("#EXT-X-STREAM-INF"))) {
    let best = null, bw = -1;
    lines.forEach((l, i) => {
      if (!l.startsWith("#EXT-X-STREAM-INF")) return;
      const b = Number((l.match(/BANDWIDTH=(\d+)/) || [])[1]) || 0, u = lines.slice(i + 1).find(x => !x.startsWith("#"));
      if (u && b > bw) { bw = b; best = abs(u); }
    });
    return { variant: best };
  }
  const map = lines.find(l => l.startsWith("#EXT-X-MAP")), init = map && (map.match(/URI="([^"]+)"/) || [])[1];
  return {
    init: init ? abs(init) : "",
    segments: lines.filter(l => !l.startsWith("#")).map(abs),
    encrypted: lines.some(l => /^#EXT-X-KEY:.*METHOD=(?!NONE)/.test(l)),
  };
}

if (typeof module !== "undefined") module.exports = {
  ASSETS_SOURCE, starLine, safeName, productFolder, orderedReviews, assetsOf, reviewMeta, assetsMarkdown, assetsHtml,
  richText, notionPage, notionChunks, notionId, parseM3u8,
};

// Prepare for AI: turns grabbed comments and reviews (or CSVs from this tool) into one compact, filtered text that
// fits in a single LLM chat, with an analysis prompt on top. No DOM and no chrome APIs, so Node tests can run it.
// Input rows use the combined layout (UNIFIED_COLUMNS in core.js).
if (typeof unifiedFromLean === "undefined" && typeof require !== "undefined") var { unifiedFromLean } = require("../../extension/lib/core.js");

const BUDGETS = [
  { id: "200k", label: "Standard chat (about 200K tokens)", context: 200000, target: 150000 },
  { id: "128k", label: "Smaller chat (about 128K tokens)", context: 128000, target: 90000 },
  { id: "1m", label: "Long-context chat (about 1M tokens)", context: 1000000, target: 700000 },
  { id: "paste", label: "One paste, roughly 25K tokens", context: 200000, target: 25000 },
];

const PROMPTS = {
  voc: {
    label: "Voice of customer",
    text: `You are a customer-research analyst. Below is a dataset of real customer comments and reviews about {topic}, collected from {platforms}. Every item starts with an ID (like S2.14) that you can cite.

Analyse the whole dataset and report:
1. Top themes: the 8 to 12 most common themes. For each, a one-line summary, roughly how many items mention it, whether it is mostly positive or negative, and 2 or 3 verbatim quotes with their IDs.
2. Pains and frustrations: what goes wrong, in the customers' own words, ranked by how often and how strongly it comes up.
3. Desired outcomes: what customers want to achieve or feel, and the job they hire the product for.
4. Objections and hesitations: doubts before buying, and reasons for returning it or not buying.
5. Triggers and delight: what made people buy, recommend or rave.
6. Language bank: 20 memorable phrases customers actually use, verbatim, with IDs.
7. Segments: how the picture changes between star ratings, platforms and sources.
8. Gaps and opportunities: unmet needs, feature requests, and what alternatives are praised for.

Rules: quote verbatim and never invent quotes; cite IDs for every quote; say when a theme rests on only a few items. The dataset is a filtered sample (the header says how), so treat counts as estimates.`,
  },
  ads: {
    label: "Ad angles and hooks",
    text: `You are a direct-response strategist. Below are real customer comments and reviews about {topic}, from {platforms}. Every item starts with an ID (like S2.14) that you can cite.

Mine the dataset for advertising material:
1. Core desires and the transformation customers describe (before vs after), with quotes and IDs.
2. The top pains and the emotional cost of each, in the customers' words.
3. Objections a skeptical buyer would have, and the proof in these comments that answers each.
4. 10 distinct ad angles. For each: the angle, who it is for, the belief it shifts, and the 2 or 3 quotes that support it.
5. 20 hook lines written in the customers' own language (mark which quotes each draws on).
6. Words and phrases to use, and ones to avoid.

Rules: base everything on the dataset, quote verbatim with IDs, and flag any angle that rests on only a few items.`,
  },
  product: {
    label: "Product improvements",
    text: `You are a product manager. Below are real customer comments and reviews about {topic}, from {platforms}. Every item starts with an ID (like S2.14) that you can cite.

Report:
1. Defects and quality problems, grouped and ranked by how often and how severely they come up, with quotes and IDs.
2. Feature requests and missing capabilities.
3. Confusing or frustrating parts of the experience (setup, sizing, delivery, support...).
4. What customers love and must not change.
5. A prioritised list of the 10 improvements that would most raise ratings, each with its evidence.

Rules: quote verbatim with IDs; separate what many customers say from one-off complaints.`,
  },
  compare: {
    label: "Competitors and alternatives",
    text: `You are a market analyst. Below are real customer comments and reviews about {topic}, from {platforms}. Every item starts with an ID (like S2.14) that you can cite.

Report:
1. Every competitor, alternative or substitute mentioned, how often, and in what light.
2. Why customers switch to or away from each, with quotes and IDs.
3. The buying criteria customers use to compare options.
4. Where {topic} wins and loses against the alternatives.
5. Positioning opportunities nobody is owning yet.

Rules: quote verbatim with IDs, and say when evidence is thin.`,
  },
};

const DEFAULT_PREP = {
  topic: "",
  include: { posts: true, comments: true, replies: true, captions: false, owner: false },
  ratings: [1, 2, 3, 4, 5],
  unrated: true,
  minWords: 4,
  minLikes: 0,
  from: "",
  to: "",
  any: "",
  none: "",
  dedupe: true,
  lowSignal: true,
  stripLinks: true,
  maxChars: 1200,
  budget: "200k",
  customTokens: 150000,
  overflow: "balanced", // "best", "balanced" or "split"
  promptId: "voc",
  prompt: "",
};

const PLATFORM_NAMES = { reddit: "Reddit", youtube: "YouTube", amazon: "Amazon", tiktok: "TikTok", trustpilot: "Trustpilot", other: "Other" };
const BOTS = /^(automoderator|\[deleted\]|\[removed\]|reddit|remindmebot|savevideo|sneakpeekbot|repostsleuthbot)$/i;

// About 4 characters per token for English; other scripts use more tokens per character.
function estimateTokens(s) {
  let ascii = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) < 128) ascii++;
  return Math.ceil(ascii / 4 + (s.length - ascii) / 1.5);
}

// Words, counting each CJK character as one (those scripts don't use spaces).
function wordCount(s) {
  return (String(s).match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
}

const num = v => { const n = Number(String(v ?? "").replace(/[, ]/g, "")); return Number.isFinite(n) ? n : 0; };

// ---------- reading CSVs ----------

// RFC 4180 CSV: quoted cells, doubled quotes, line breaks inside quotes, CRLF or LF, an optional BOM.
function parseCsv(text) {
  text = String(text).replace(/^﻿/, "");
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const LEAN_SIGNS = [
  ["reddit", ["Post_ID", "Subreddit"]], ["youtube", ["Video_ID", "Channel"]], ["tiktok", ["Video_ID", "Creator"]],
  ["amazon", ["Product_ID", "Store"]], ["trustpilot", ["Company_ID", "Experience_date"]],
];
// Columns that hold the row's own text in Wide layouts, deepest level first, with the type each one means.
const TEXT_COLUMNS = [
  ["Last_level_comment_text", "reply"], ["Reply_text", "reply"], ["Main_comment_text", "comment"], ["Review_text", "review"],
  ["Post_text", "post"], ["Video_description", "video"], ["Video_caption", "video"],
  ["Text", "comment"], ["Comment", "comment"], ["Comments", "comment"], ["Body", "comment"], ["Content", "comment"], ["Review", "review"], ["Message", "comment"],
];
const LEVEL_FIELDS = {
  Last_level_comment_text: { likes: "Last_level_upvote", time: "Last_level_comment_time", author: "Last_level_comment_author" },
  Reply_text: { likes: ["Reply_upvote", "Reply_likes"], time: "Reply_time", author: "Reply_user" },
  Main_comment_text: { likes: ["Main_comment_upvote", "Main_comment_likes"], time: "Main_comment_post_time", author: "Main_comment_author" },
  Review_text: { likes: ["Helpful", "Likes"], time: "Review_time", author: "Review_author", rating: "Review_rating", title: "Review_title" },
  Post_text: { likes: "Post_upvote", time: "Post_time", author: "Post_author", title: "Post_title" },
  Video_description: { likes: "Video_likes", time: "Video_time", author: "Channel", title: "Video_title" },
  Video_caption: { likes: "Video_likes", time: "Video_time", author: "Creator" },
};

// One CSV file -> { kind, rows } with rows in the combined layout. Knows this tool's Lean, Wide and combined
// layouts, and makes a best guess for any other CSV with a text column.
function rowsFromCsv(text, filename = "") {
  const table = parseCsv(text);
  if (table.length < 2) throw new Error(`${filename || "That file"} has no rows.`);
  const head = table[0].map(h => h.trim());
  const rows = table.slice(1).filter(r => r.some(c => c !== "")).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
  const has = cols => cols.every(c => head.includes(c));
  if (has(["Platform", "Source_ID", "Text"])) return { kind: "combined", rows };
  if (has(["ID", "Text"])) {
    const lean = LEAN_SIGNS.find(([, cols]) => has(cols));
    if (lean) return { kind: lean[0], rows: unifiedFromLean(lean[0], rows) };
  }
  return { kind: "generic", rows: genericRows(head, rows, filename) };
}

function genericRows(head, rows, filename) {
  const lower = Object.fromEntries(head.map(h => [h.toLowerCase(), h]));
  const col = names => { for (const n of [].concat(names)) { const h = lower[String(n).toLowerCase()]; if (h) return h; } return null; };
  const texts = TEXT_COLUMNS.map(([c, type]) => [col(c), type, c]).filter(([h]) => h);
  if (!texts.length) {
    // No known name: the column with the longest text on average, if it reads like prose.
    const avg = h => rows.reduce((n, r) => n + String(r[h] || "").length, 0) / rows.length;
    const best = head.map(h => [h, avg(h)]).filter(([h]) => rows.some(r => /[a-z]{2,}\s+[a-z]{2,}/i.test(r[h] || ""))).sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] >= 15) texts.push([best[0], "comment", best[0]]);
  }
  if (!texts.length) throw new Error(`${filename || "That file"} has no text column (looked for Text, Review_text, Comment, Body...).`);
  const guess = (/reddit/i.test(filename) || col("Subreddit")) ? "reddit" : (/youtube/i.test(filename) || col("Channel")) ? "youtube"
    : (/tiktok/i.test(filename) || col("Creator")) ? "tiktok" : (/amazon/i.test(filename) || col("Product_title")) ? "amazon"
    : (/trustpilot/i.test(filename) || col("TrustScore")) ? "trustpilot" : "other";
  const sourceTitle = col(["Post_title", "Video_title", "Video_caption", "Product_title", "Company", "Source_title", "Title"]);
  const sourceId = col(["Post_url", "Video_url", "Product_url", "Company_ID", "Source_ID"]) || sourceTitle;
  const fileTitle = filename.replace(/\.csv$/i, "");
  return rows.map((r, i) => {
    const hit = texts.find(([h]) => String(r[h] || "").trim()) || texts[0];
    const [h, type, canonical] = hit, lv = LEVEL_FIELDS[canonical] || {};
    const pick = names => { const c = names && col(names); return c ? r[c] : ""; };
    return {
      Platform: guess, Source_ID: (sourceId && r[sourceId]) || fileTitle, Source_title: (sourceTitle && r[sourceTitle]) || fileTitle,
      Community: pick(["Subreddit", "Channel", "Creator", "Store"]) || "",
      ID: pick(["Comment_id", "Review_id", "ID", "Id"]) || String(i + 1), Type: type, Parent_ID: pick(["Parent_id", "Parent_ID"]) || "",
      Depth: pick("Depth") || "", Author: pick(lv.author) || pick(["Author", "User", "Username", "Name"]) || "", Is_owner: "",
      Rating: pick(lv.rating) || pick(["Rating", "Stars", "Star_rating"]) || "", Likes: pick(lv.likes) || pick(["Likes", "Upvotes", "Helpful", "Votes"]) || "",
      Replies: "", Time: pick(lv.time) || pick(["Time", "Date", "Created", "Created_at", "Published"]) || "",
      Title: pick(lv.title && lv.title !== sourceTitle ? lv.title : null) || "", Text: r[h] || "",
      Variant: pick("Variant") || "", Country: pick("Country") || "", Verified: pick("Verified") || "", Link: pick(["Comment_link", "Review_link", "Link", "URL"]) || "",
    };
  });
}

// ---------- the pipeline ----------

function toItems(rows) {
  return rows.map((r, index) => {
    const platform = r.Platform || "other", depth = String(r.Depth) === "" ? null : Number(r.Depth);
    const rating = String(r.Rating ?? "").trim() === "" || depth === 0 ? null : Number(r.Rating);
    return {
      index, platform, source: platform + ":" + (r.Source_ID || ""), sourceTitle: r.Source_title || "", community: r.Community || "",
      id: String(r.ID ?? ""), type: String(r.Type || "").toLowerCase(), parentId: String(r.Parent_ID ?? ""), depth,
      author: r.Author || "", owner: r.Is_owner === "yes", rating: Number.isFinite(rating) ? rating : null,
      likes: num(r.Likes), replies: num(r.Replies), time: String(r.Time || ""), title: String(r.Title || "").trim(),
      text: String(r.Text || ""), variant: r.Variant || "", country: r.Country || "", verified: r.Verified === "yes", link: r.Link || "",
      subject: depth === 0, row: r,
    };
  });
}

// Which "include" switch an item falls under, or null for subject rows without text (products, companies).
function category(it) {
  if (it.subject) {
    if (!it.text.trim()) return null;
    return it.platform === "reddit" || it.type === "post" ? "posts" : "captions";
  }
  if (it.owner) return "owner";
  return it.type === "reply" || (it.depth != null && it.depth > 1) ? "replies" : "comments";
}

function cleanText(s, o) {
  s = String(s || "");
  if (o.stripLinks) s = s.replace(/https?:\/\/\S+|www\.\S+/gi, "[link]");
  s = s.replace(/[ \t ]+/g, " ").replace(/\s*\n\s*/g, " / ").replace(/( \/ )+/g, " / ").trim();
  if (o.maxChars && s.length > o.maxChars) s = s.slice(0, o.maxChars).replace(/\s+\S*$/, "") + " …";
  return s;
}

// Emoji-only, tag-only or link-only comments, bots, and deleted or removed comments.
function lowSignal(it) {
  if (BOTS.test(it.author.trim())) return true;
  const t = it.text.trim();
  if (/^\[(deleted|removed)\]$/i.test(t)) return true;
  const rest = t.replace(/https?:\/\/\S+/g, "").replace(/@[\w.]+/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
  return rest.length < 2;
}

const terms = s => String(s || "").split(/[,\n]/).map(x => x.trim().toLowerCase()).filter(Boolean);
const normal = s => s.toLowerCase().replace(/\[link\]|@[\w.]+/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function score(it) {
  return Math.log1p(it.likes) + Math.min(it.words, 150) / 50 + 0.3 * Math.log1p(it.replies) + (it.dupes > 1 ? Math.log2(it.dupes) : 0);
}

function ratingBucket(it) { return it.rating == null ? "unrated" : String(Math.round(it.rating)); }

// Picks items worth the most until the budget is used. "balanced" first gives each platform x star-rating group a
// share in proportion to the square root of its size, so small groups (the few 2-star reviews) still get a voice.
function select(pool, budget, mode) {
  const byScore = list => [...list].sort((a, b) => b.score - a.score || a.index - b.index);
  const chosen = new Set();
  let used = 0;
  const take = it => { if (chosen.has(it) || used + it.tokens > budget) return false; chosen.add(it); used += it.tokens; return true; };
  if (mode === "balanced") {
    const groups = new Map();
    for (const it of pool) {
      const k = it.platform + "|" + ratingBucket(it);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    }
    const weight = [...groups.values()].reduce((s, g) => s + Math.sqrt(g.reduce((t, it) => t + it.tokens, 0)), 0);
    for (const g of groups.values()) {
      let share = budget * Math.sqrt(g.reduce((t, it) => t + it.tokens, 0)) / weight;
      for (const it of byScore(g)) { if (it.tokens > share) continue; if (take(it)) share -= it.tokens; }
    }
  }
  for (const it of byScore(pool)) take(it);
  return chosen;
}

function fillPrompt(text, o, platforms) {
  return String(text)
    .replaceAll("{topic}", o.topic.trim() || "the products, brands and topics in the sources")
    .replaceAll("{platforms}", platforms.length ? platforms.map(p => PLATFORM_NAMES[p] || p).join(", ") : "online platforms");
}

function budgetTokens(o) {
  if (o.budget === "custom") return Math.max(1000, Number(o.customTokens) || 150000);
  return (BUDGETS.find(b => b.id === o.budget) || BUDGETS[0]).target;
}

const fmtNum = n => Number(n).toLocaleString("en-US");
const day = t => /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : t;
const snippet = (s, n) => { s = cleanText(s, { stripLinks: true }); return s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "…" : s; };

function itemLine(it, parentText) {
  const bits = [it.ref];
  if (it.subject) bits.push(it.platform === "reddit" ? "(post)" : "(caption)");
  if (it.owner) bits.push("(owner reply)");
  if (it.rating != null) bits.push("★" + Math.round(it.rating));
  if (it.likes > 0) bits.push("+" + fmtNum(it.likes));
  if (it.time) bits.push(day(it.time));
  if (it.variant) bits.push("[" + it.variant + "]");
  if (it.dupes > 1) bits.push("×" + it.dupes);
  let body = it.clean;
  if (it.title) body = it.title.replace(/[\s.]*$/, "") + ". " + body;
  const re = parentText ? ` (re: "${parentText}")` : "";
  return (it.indent ? "  ↳ " : "") + bits.join(" ") + re + " — " + body;
}

function sourceLine(s) {
  const bits = [`[${s.ref}] ${PLATFORM_NAMES[s.platform] || s.platform}`];
  if (s.community && s.community !== s.title) bits.push(s.community);
  if (s.title) bits.push(`"${s.title}"`);
  if (s.rating) bits.push(`${s.rating}★ average`);
  if (s.total) bits.push(`${fmtNum(s.total)} ${s.platform === "amazon" ? "ratings" : s.platform === "trustpilot" ? "reviews" : "comments"} on the site`);
  bits.push(`${fmtNum(s.kept)} of ${fmtNum(s.count)} grabbed items shown`);
  return "## " + bits.join(" · ");
}

// rows (combined layout) + options -> { parts: [text], stats, kept, ... }
function prepare(rows, opts = {}) {
  const o = { ...DEFAULT_PREP, ...opts, include: { ...DEFAULT_PREP.include, ...(opts.include || {}) } };
  const items = toItems(rows);
  const byRef = new Map(items.map(it => [it.source + "|" + it.id, it]));
  const sources = new Map();
  for (const it of items) {
    if (!sources.has(it.source)) sources.set(it.source, { key: it.source, platform: it.platform, title: it.sourceTitle, community: it.community, rating: "", total: "", count: 0, kept: 0, order: sources.size });
    const s = sources.get(it.source);
    if (it.subject) { s.rating = it.row.Rating || ""; s.total = num(it.row.Replies) || ""; if (it.sourceTitle) s.title = it.sourceTitle; }
    if (category(it)) s.count++;
  }

  const anyTerms = terms(o.any), noneTerms = terms(o.none);
  const ratings = new Set((o.ratings || []).map(Number));
  const removed = { type: 0, lowSignal: 0, rating: 0, short: 0, likes: 0, date: 0, keywords: 0, duplicates: 0, budget: 0 };
  let considered = 0;
  const pool = [];
  for (const it of items) {
    const cat = category(it);
    if (!cat) continue;
    considered++;
    if (!o.include[cat]) { removed.type++; continue; }
    if (o.lowSignal && lowSignal(it)) { removed.lowSignal++; continue; }
    if (it.rating != null ? !ratings.has(Math.round(it.rating)) : !o.unrated && !it.subject) { removed.rating++; continue; }
    it.clean = cleanText(it.text, o);
    it.words = wordCount(it.title + " " + it.clean);
    if (it.words < (Number(o.minWords) || 0)) { removed.short++; continue; }
    if (it.likes < (Number(o.minLikes) || 0)) { removed.likes++; continue; }
    const d = day(it.time);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && ((o.from && d < o.from) || (o.to && d > o.to))) { removed.date++; continue; }
    const hay = (it.title + " " + it.text).toLowerCase();
    if ((anyTerms.length && !anyTerms.some(t => hay.includes(t))) || noneTerms.some(t => hay.includes(t))) { removed.keywords++; continue; }
    pool.push(it);
  }

  // The same text posted more than once becomes one item marked ×N (a repeated complaint is a signal).
  let unique = pool;
  if (o.dedupe) {
    const seen = new Map();
    unique = [];
    for (const it of pool) {
      const k = normal(it.title + " " + it.clean).slice(0, 240);
      const first = k.length >= 3 && seen.get(k);
      if (first) { first.dupes = (first.dupes || 1) + 1; first.likes += it.likes; removed.duplicates++; continue; }
      if (k.length >= 3) seen.set(k, it);
      unique.push(it);
    }
  }

  const budget = budgetTokens(o);
  for (const it of unique) { it.dupes = it.dupes || 1; it.score = score(it); it.tokens = estimateTokens(itemLine({ ...it, ref: "S00.000" }, "")) + (it.type === "reply" ? 25 : 2); }
  const fullTokens = unique.reduce((t, it) => t + it.tokens, 0);
  const overhead = 1200 + 60 * sources.size;
  let chosen = new Set(unique);
  if (o.overflow !== "split" && fullTokens + overhead > budget) chosen = select(unique, budget - overhead, o.overflow);
  removed.budget = unique.length - chosen.size;
  const kept = unique.filter(it => chosen.has(it)).sort((a, b) => sources.get(a.source).order - sources.get(b.source).order || a.index - b.index);

  // IDs (S2.14) in reading order; replies sit under their comment, or say what they answer when it was left out.
  const sourceList = [...sources.values()].filter(s => kept.some(it => it.source === s.key));
  sourceList.forEach((s, i) => { s.ref = "S" + (i + 1); s.n = 0; });
  const keptSet = new Set(kept);
  for (const it of kept) {
    const s = sources.get(it.source);
    s.kept++;
    it.ref = `${s.ref}.${++s.n}`;
    const parent = byRef.get(it.source + "|" + it.parentId);
    it.indent = !it.subject && (it.type === "reply" || (it.depth || 0) > 1);
    it.parentText = it.indent && parent && !parent.subject && !keptSet.has(parent) ? snippet(parent.text, 70) : "";
  }

  const platforms = [...new Set(kept.map(it => it.platform))];
  const perPlatform = platforms.map(p => `${PLATFORM_NAMES[p] || p} ${fmtNum(kept.filter(it => it.platform === p).length)}`).join(" · ");
  const prompt = fillPrompt(o.prompt || PROMPTS[o.promptId]?.text || PROMPTS.voc.text, o, platforms);
  const filters = describeFilters(o, removed, budget);
  const header = [
    `# Dataset: ${fmtNum(kept.length)} customer comments and reviews`,
    `${fmtNum(sourceList.length)} sources · ${perPlatform} · prepared ${new Date().toISOString().slice(0, 10)}`,
    `How it was filtered: ${filters}`,
    `How to read a line: ID, ★ star rating, +likes (upvotes, helpful votes), date, [variant], ×N when the same text was posted N times, then the text. "↳" marks a reply to the line above; (re: "...") quotes the start of a comment that was left out.`,
  ].join("\n");

  const blocks = [];
  for (const s of sourceList) {
    const lines = kept.filter(it => it.source === s.key).map(it => itemLine(it, it.parentText));
    blocks.push({ head: sourceLine(s), lines });
  }

  // One text, or (split) parts that each fit the budget. Part 1 carries the instructions, the last part asks for the analysis.
  const parts = [];
  const intro = `${prompt}\n\n---\n\n${header}\n`;
  if (o.overflow !== "split" || estimateTokens(intro) + fullTokens + overhead <= budget) {
    parts.push(intro + blocks.map(b => `\n${b.head}\n${b.lines.join("\n")}\n`).join(""));
  } else {
    let cur = [], size = 0;
    const flush = () => { if (cur.length) parts.push(cur.join("\n")); cur = []; size = 0; };
    const room = budget - overhead;
    for (const b of blocks) {
      let headDone = false;
      for (const line of b.lines) {
        const t = estimateTokens(line) + 1;
        if (size + t > room && cur.length) flush();
        if (!headDone || !cur.length) { cur.push("", headDone ? b.head + " (continued)" : b.head); size += estimateTokens(b.head); headDone = true; }
        cur.push(line); size += t;
      }
    }
    flush();
    const n = parts.length;
    for (let i = 0; i < n; i++) {
      const top = i === 0
        ? `I'm going to send you a dataset in ${n} parts. After each part, reply only "Received part ${i + 1} of ${n}" and wait. When you have all ${n} parts, follow these instructions:\n\n${prompt}\n\n---\n\n${header}\n\nPart 1 of ${n}`
        : `Part ${i + 1} of ${n} of the dataset. ${i + 1 < n ? `Reply only "Received part ${i + 1} of ${n}".` : ""}`;
      const end = i === n - 1 ? `\n\n---\n\nThat was the last part (${n} of ${n}). Now do the analysis described in part 1, across all ${n} parts.` : "";
      parts[i] = `${top}\n${parts[i]}${end}`;
    }
  }

  const tokens = parts.map(estimateTokens);
  const breakdown = {};
  for (const it of kept) {
    const p = (breakdown[it.platform] = breakdown[it.platform] || { total: 0, ratings: {} });
    p.total++;
    const b = ratingBucket(it);
    p.ratings[b] = (p.ratings[b] || 0) + 1;
  }
  return {
    parts, tokens, totalTokens: tokens.reduce((a, b) => a + b, 0), budget, considered, removed, kept, breakdown,
    sources: sourceList.map(s => ({ ref: s.ref, platform: s.platform, title: s.title, kept: s.kept, count: s.count })),
    csvRows: kept.map(it => ({ Item_ID: it.ref, Times_posted: it.dupes, ...it.row })),
  };
}

function describeFilters(o, removed, budget) {
  const inc = Object.entries({ posts: "Reddit posts", comments: "comments and reviews", replies: "replies", captions: "video descriptions", owner: "creator and company replies" })
    .filter(([k]) => o.include[k]).map(([, v]) => v);
  const bits = [`includes ${inc.join(", ")}`];
  const r = (o.ratings || []).map(Number).sort();
  if (r.length < 5) bits.push(`only ${r.map(x => x + "★").join(", ")} ratings${o.unrated ? " (plus unrated comments)" : ""}`);
  else if (!o.unrated) bits.push("rated items only");
  if (Number(o.minWords)) bits.push(`at least ${o.minWords} words`);
  if (Number(o.minLikes)) bits.push(`at least ${o.minLikes} likes`);
  if (o.from || o.to) bits.push(`dated ${o.from || "any time"} to ${o.to || "today"}`);
  if (terms(o.any).length) bits.push(`mentions any of: ${terms(o.any).join(", ")}`);
  if (terms(o.none).length) bits.push(`none of: ${terms(o.none).join(", ")}`);
  if (o.lowSignal) bits.push("bots, deleted and emoji-only comments removed");
  if (o.dedupe && removed.duplicates) bits.push(`${fmtNum(removed.duplicates)} repeated texts merged`);
  if (o.stripLinks) bits.push("links replaced with [link]");
  if (o.maxChars) bits.push(`texts over ${fmtNum(o.maxChars)} characters cut`);
  if (removed.budget) bits.push(`${fmtNum(removed.budget)} items left out to fit about ${fmtNum(budget)} tokens (${o.overflow === "best" ? "kept the most liked and detailed" : "kept a balanced sample across platforms and star ratings, most liked and detailed first"})`);
  return bits.join("; ") + ".";
}

if (typeof module !== "undefined") module.exports = {
  BUDGETS, PROMPTS, DEFAULT_PREP, estimateTokens, wordCount, parseCsv, rowsFromCsv, prepare, lowSignal, cleanText, toItems,
};

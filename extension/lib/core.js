// Shared code: link parsing, the add*/row builders and toCsv, lifted unchanged from Comments_to_CSV.html,
// plus storage packing and the combined (all platforms) layout. Loaded by the service worker (importScripts),
// the extension pages (<script>) and the Node tests (require).

const QUERY = "?limit=500&raw_json=1";
const EXCEL_CELL_LIMIT = 32767;
const LEAN_COLUMNS = [
  "ID", "Type", "Post_ID", "Parent_ID", "Depth", "Subreddit", "Author", "Is_OP", "Upvotes", "Replies",
  "Time", "Title", "Text", "Media", "Link",
];
const WIDE_COLUMNS = [
  "Subreddit", "Post_title", "Post_upvote", "Post_author", "Post_text", "Number_of_comments", "Post_image",
  "Comment_link",
  "Main_comment_author", "Main_comment_post_time", "Main_comment_upvote", "Main_comment_text", "Main_comment_image",
  "Reply_user", "Reply_text", "Reply_upvote", "Reply_time", "Reply_image",
  "Last_level_comment_author", "Last_level_comment_text", "Last_level_upvote", "Last_level_comment_time",
  "Post_url", "Post_time", "Post_link", "Depth", "Comment_id", "Parent_id",
];
// YouTube mirrors the Reddit layouts: Video for Post, Channel for Subreddit, Likes for Upvotes.
const YT_LEAN_COLUMNS = [
  "ID", "Type", "Video_ID", "Parent_ID", "Depth", "Channel", "Author", "Is_Creator", "Likes", "Replies", "Views",
  "Time", "Title", "Text", "Media", "Link",
];
const YT_WIDE_COLUMNS = [
  "Channel", "Video_title", "Video_likes", "Video_views", "Video_description", "Number_of_comments", "Video_thumbnail",
  "Comment_link",
  "Main_comment_author", "Main_comment_post_time", "Main_comment_likes", "Main_comment_text", "Main_comment_image",
  "Reply_user", "Reply_text", "Reply_likes", "Reply_time", "Reply_image",
  "Video_url", "Video_time", "Depth", "Comment_id", "Parent_id",
];
// Amazon mirrors them too: Product for Post, Store for Subreddit, Helpful for Upvotes, Verified for Is_OP.
const AMZ_LEAN_COLUMNS = [
  "ID", "Type", "Product_ID", "Parent_ID", "Depth", "Store", "Author", "Verified", "Rating", "Helpful", "Total_ratings",
  "Time", "Title", "Text", "Variant", "Country", "Media", "Link",
];
const AMZ_WIDE_COLUMNS = [
  "Store", "Product_title", "Product_rating", "Total_ratings", "Product_image",
  "Review_link", "Review_author", "Review_time", "Review_rating", "Review_title", "Review_text", "Review_image",
  "Verified", "Helpful", "Variant", "Country",
  "Product_url", "Depth", "Review_id", "Parent_id",
];
// TikTok mirrors YouTube: Creator for Channel, plus the commenter's display name and Shares.
const TT_LEAN_COLUMNS = [
  "ID", "Type", "Video_ID", "Parent_ID", "Depth", "Creator", "Author", "Author_name", "Is_Creator", "Likes", "Replies", "Shares", "Views",
  "Time", "Text", "Media", "Link",
];
const TT_WIDE_COLUMNS = [
  "Creator", "Video_caption", "Video_likes", "Video_views", "Video_shares", "Number_of_comments", "Video_cover",
  "Main_comment_author", "Main_comment_post_time", "Main_comment_likes", "Main_comment_text",
  "Reply_user", "Reply_text", "Reply_likes", "Reply_time",
  "Video_url", "Video_time", "Depth", "Comment_id", "Parent_id",
];
// Trustpilot mirrors Amazon: Company for Product, Likes for Helpful, plus Experience_date, Language and the company's reply.
const TP_LEAN_COLUMNS = [
  "ID", "Type", "Company_ID", "Parent_ID", "Depth", "Company", "Author", "Verified", "Rating", "Likes", "Total_reviews",
  "Time", "Experience_date", "Title", "Text", "Country", "Language", "Link",
];
const TP_WIDE_COLUMNS = [
  "Company", "Company_ID", "TrustScore", "Total_reviews", "Company_website",
  "Review_link", "Review_author", "Review_time", "Experience_date", "Review_rating", "Review_title", "Review_text",
  "Verified", "Likes", "Country", "Language", "Author_reviews", "Company_reply", "Company_reply_time",
  "Company_url", "Depth", "Review_id", "Parent_id",
];
// Ulta mirrors Trustpilot: Product for Company, Helpful for Likes, plus Recommends, the reviewer's Location, the
// review's Details (Pros, Cons, Skin type ...), and the brand's reply.
const ULTA_LEAN_COLUMNS = [
  "ID", "Type", "Product_ID", "Parent_ID", "Depth", "Brand", "Author", "Verified", "Rating", "Helpful", "Total_reviews",
  "Time", "Title", "Text", "Recommends", "Location", "Details", "Media", "Link",
];
const ULTA_WIDE_COLUMNS = [
  "Brand", "Product_title", "Product_rating", "Total_reviews", "Product_image",
  "Review_link", "Review_author", "Review_time", "Review_rating", "Review_title", "Review_text", "Review_image",
  "Verified", "Helpful", "Not_helpful", "Recommends", "Location", "Details", "Syndicated_from", "Brand_reply", "Brand_reply_time",
  "Product_url", "Depth", "Review_id", "Parent_id",
];
const COLUMN_SETS = {
  reddit: { lean: LEAN_COLUMNS, wide: WIDE_COLUMNS },
  youtube: { lean: YT_LEAN_COLUMNS, wide: YT_WIDE_COLUMNS },
  amazon: { lean: AMZ_LEAN_COLUMNS, wide: AMZ_WIDE_COLUMNS },
  tiktok: { lean: TT_LEAN_COLUMNS, wide: TT_WIDE_COLUMNS },
  trustpilot: { lean: TP_LEAN_COLUMNS, wide: TP_WIDE_COLUMNS },
  ulta: { lean: ULTA_LEAN_COLUMNS, wide: ULTA_WIDE_COLUMNS },
};

// ---------- links ----------

// A YouTube link -> its 11-character video ID, or null.
function youtubeId(token) {
  const m = token.match(/(?:youtube\.com\/(?:watch\?(?:[^\s#]*&)?v=|shorts\/|live\/|embed\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i);
  return m ? m[1] : null;
}

// An Amazon product link -> { host, asin }, or null. Works for any Amazon store (amazon.com, .com.au, .co.uk ...).
function amazonLink(token) {
  const m = token.match(/(?:\/\/|^)(?:www\.|smile\.|m\.)?(amazon\.(?:com?\.)?[a-z]{2,3})\/(?:[^\s?#]*?\/)?(?:dp|gp\/product|product-reviews|gp\/aw\/d|exec\/obidos\/ASIN)\/([A-Z0-9]{10})(?![A-Z0-9])/i);
  return m ? { host: m[1].toLowerCase(), asin: m[2].toUpperCase() } : null;
}

// One pasted token -> a link entry, or null if it is not a Reddit, YouTube or Amazon link.
// Reddit thread links get id + url (the .json address). Share links cannot be converted, so they only keep raw.
function parseLink(token) {
  const yt = youtubeId(token);
  if (yt) return { key: "yt:" + yt, id: yt, platform: "youtube", raw: token, label: `youtube.com/watch?v=${yt}`, url: `https://www.youtube.com/watch?v=${yt}` };
  const amz = amazonLink(token);
  if (amz) return { key: "amz:" + amz.asin, id: amz.asin, platform: "amazon", raw: token, label: `${amz.host}/dp/${amz.asin}`, url: `https://www.${amz.host}/product-reviews/${amz.asin}/#ctc=${amz.asin}` };
  const tp = trustpilotLink(token);
  if (tp) return { key: "tp:" + tp.id, id: tp.id, platform: "trustpilot", raw: token, label: `trustpilot.com/review/${tp.id}`, url: `https://${tp.host}/review/${encodeURIComponent(tp.id)}#ctc=${encodeURIComponent(tp.id)}` };
  const ul = ultaLink(token);
  if (ul) return { key: "ulta:" + ul.id.toLowerCase(), id: ul.id, platform: "ulta", raw: token, label: `ulta.com/p/${ul.slug}`, url: `${ul.url}#ctc=${ul.id}` };
  const tt = tiktokLink(token);
  if (tt) return { key: "tt:" + tt.id, id: tt.id, platform: "tiktok", raw: token, label: `tiktok.com/@${tt.user}/video/${tt.id}`, url: `https://www.tiktok.com/@${tt.user}/video/${tt.id}#ctc=${tt.id}` };
  if (/^https?:\/\/(?:vm|vt)\.tiktok\.com\//i.test(token)) return { key: token, id: null, platform: "tiktok", raw: token, label: token, url: token };
  // Short links (amzn.to, a.co) can't be read until opened; grabbing them adds the product anyway.
  if (/^https?:\/\/(?:www\.)?(?:amzn\.(?:to|asia|eu)|a\.co)\//i.test(token)) return { key: token, id: null, platform: "amazon", raw: token, label: token, url: token };
  const m = token.match(/reddit\.com\/((?:r|u|user)\/[^\/\s]+)\/comments\/([a-z0-9]+)/i);
  const s = token.match(/redd\.it\/([a-z0-9]+)/i);
  if (m) {
    const id = m[2].toLowerCase();
    return { key: id, id, platform: "reddit", raw: token, label: `${m[1]}/comments/${m[2]}`, url: `https://www.reddit.com/${m[1]}/comments/${m[2]}.json${QUERY}` };
  }
  if (s) {
    const id = s[1].toLowerCase();
    return { key: id, id, platform: "reddit", raw: token, label: `redd.it/${s[1]}`, url: `https://www.reddit.com/comments/${s[1]}.json${QUERY}` };
  }
  if (/^https?:\/\/[^\s]*reddit\.com\//i.test(token)) return { key: token, id: null, platform: "reddit", raw: token, label: token, url: null };
  return null;
}

// Where a link's grabbed data lives in the store.
const storeKey = e => ({ youtube: "yt_", amazon: "amz_", tiktok: "tt_", trustpilot: "tp_", ulta: "ulta_" }[e.platform] || "t3_") + e.id;

// ---------- reading thread JSON ----------

function walk(children, comments, stubs) {
  for (const child of children) {
    const d = child.data || {};
    if (child.kind === "t1") {
      if (!comments.has(d.name)) comments.set(d.name, d);
      if (d.replies && typeof d.replies === "object") walk(d.replies.data.children, comments, stubs);
    } else if (child.kind === "more") stubs.push(d);
  }
}

// Files saved without raw_json=1 have & < > escaped. A bare one proves the file is raw.
function isEscaped(post, comments) {
  const texts = [post.title || "", post.selftext || "", ...[...comments.values()].map(c => c.body || "")];
  if (texts.some(t => /[<>]|&(?!amp;|lt;|gt;)/.test(t))) return false;
  return texts.some(t => /&(amp|lt|gt);/.test(t));
}

const unescape = t => (t || "").replace(/&(amp|lt|gt);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">" }[e]));

// Adds one saved thread page to the store, merging with anything already there. Returns the thread.
function addThread(store, data) {
  let post, listing;
  try {
    post = data[0].data.children[0].data;
    listing = data[1].data.children;
    if (!post.name.startsWith("t3_")) throw 0;
  } catch { throw new Error("That is not a Reddit thread page."); }
  const comments = new Map(), stubs = [];
  walk(listing, comments, stubs);
  if (isEscaped(post, comments)) {
    post.title = unescape(post.title);
    post.selftext = unescape(post.selftext);
    for (const c of comments.values()) c.body = unescape(c.body);
  }
  let t = store.get(post.name);
  if (!t) store.set(post.name, t = { post, comments: new Map(), stubs: [] });
  for (const [name, c] of comments) if (!t.comments.has(name)) t.comments.set(name, c);
  t.stubs.push(...stubs);
  return t;
}

// ---------- building rows ----------

const when = utc => utc ? new Date(utc * 1000).toISOString().slice(0, 19).replace("T", " ") : "";
const fullUrl = p => p ? "https://www.reddit.com" + p : "";
const IMAGE_URL = /https?:\/\/[^\s<>()\[\]]+/g;
const looksLikeImage = u => /\.(jpe?g|png|gif|webp)(\?|$)/i.test(u) || /\/\/(i|preview)\.redd\.it\//i.test(u) || /\/\/i\.imgur\.com\//i.test(u);

function images(d, text) {
  const found = [];
  const meta = d.media_metadata || {};
  const order = d.gallery_data ? d.gallery_data.items.map(i => i.media_id) : Object.keys(meta);
  for (const id of order) {
    const m = meta[id];
    const u = m && (m.s && (m.s.u || m.s.gif || m.s.mp4) || m.ext);
    if (u) found.push(u);
  }
  if (d.name && d.name.startsWith("t3_") && d.url && (d.post_hint === "image" || looksLikeImage(d.url))) found.push(d.url);
  for (const u of (text || "").match(IMAGE_URL) || []) if (looksLikeImage(u)) found.push(u);
  return [...new Set(found.map(u => u.replace(/&amp;/g, "&")))].join("\n");
}

function childrenByParent(comments) {
  const byParent = new Map();
  for (const [name, c] of comments) {
    if (!byParent.has(c.parent_id)) byParent.set(c.parent_id, []);
    byParent.get(c.parent_id).push(name);
  }
  return byParent;
}


// One row per post / comment / reply with a single Text column. ID is Reddit's own ID, so it never changes.
function leanRows(t) {
  const { post, comments } = t, rows = [];
  const byParent = childrenByParent(comments);
  const below = new Map();
  const countBelow = name => {
    if (!below.has(name)) below.set(name, (byParent.get(name) || []).reduce((n, k) => n + 1 + countBelow(k), 0));
    return below.get(name);
  };
  const postText = post.selftext || "";
  const media = [images(post, postText), !post.is_self && post.url ? post.url : ""].filter(Boolean).join("\n");
  rows.push({
    ID: post.id, Type: "post", Post_ID: post.id, Parent_ID: "", Depth: 0, Subreddit: post.subreddit || "",
    Author: post.author || "", Is_OP: "yes", Upvotes: post.score ?? "", Replies: post.num_comments ?? "",
    Time: when(post.created_utc), Title: post.title || "", Text: postText,
    Media: [...new Set(media.split("\n"))].join("\n"), Link: fullUrl(post.permalink),
  });
  function emit(name, depth) {
    const c = comments.get(name), kids = byParent.get(name) || [];
    rows.push({
      ID: c.id, Type: depth === 1 ? "comment" : "reply", Post_ID: post.id, Parent_ID: (c.parent_id || "").split("_").pop(),
      Depth: depth ?? "", Subreddit: post.subreddit || "", Author: c.author || "",
      Is_OP: c.author && c.author === post.author && c.author !== "[deleted]" ? "yes" : "",
      Upvotes: c.score ?? "", Replies: countBelow(name), Time: when(c.created_utc),
      Title: "", Text: c.body || "", Media: images(c, c.body), Link: fullUrl(c.permalink),
    });
    for (const kid of kids) emit(kid, depth == null ? null : depth + 1);
  }
  for (const name of byParent.get(post.name) || []) emit(name, 1);
  for (const [parent, kids] of byParent)
    if (parent !== post.name && !comments.has(parent)) for (const name of kids) emit(name, null);
  return rows;
}

function threadRows(t, repeat) {
  const post = t.post, comments = t.comments, rows = [];
  const postUrl = fullUrl(post.permalink);
  const postId = { Subreddit: post.subreddit || "", Post_title: post.title || "" };
  const postCells = {
    ...postId,
    Post_upvote: post.score ?? "", Post_author: post.author || "", Post_text: post.selftext || "",
    Number_of_comments: post.num_comments ?? "", Post_image: images(post, post.selftext),
    Post_url: postUrl, Post_time: when(post.created_utc),
    Post_link: !post.is_self && post.url ? post.url : "",
  };
  const mainCells = c => ({
    Main_comment_author: c.author || "", Main_comment_post_time: when(c.created_utc),
    Main_comment_upvote: c.score ?? "", Main_comment_text: c.body || "", Main_comment_image: images(c, c.body),
  });
  const replyCells = c => ({
    Reply_user: c.author || "", Reply_text: c.body || "", Reply_upvote: c.score ?? "",
    Reply_time: when(c.created_utc), Reply_image: images(c, c.body),
  });
  const lastCells = c => ({
    Last_level_comment_author: c.author || "", Last_level_comment_text: c.body || "",
    Last_level_upvote: c.score ?? "", Last_level_comment_time: when(c.created_utc),
  });

  const byParent = childrenByParent(comments);

  if (!repeat || comments.size === 0)
    rows.push({ ...postCells, Comment_link: postUrl, Depth: 0, Comment_id: post.id, Parent_id: "" });

  // main = the top-level comment this row sits under, reply = the level-2 comment it sits under
  function emit(name, depth, main, reply) {
    const c = comments.get(name);
    if (depth === 1) main = c;
    if (depth === 2) reply = c;
    const own = depth === 1 ? mainCells(c) : depth === 2 ? replyCells(c) : lastCells(c);
    const parents = repeat ? { ...postCells, ...(main && depth > 1 ? mainCells(main) : {}), ...(reply && depth > 2 ? replyCells(reply) : {}) } : postId;
    rows.push({
      ...parents, ...own, Comment_link: fullUrl(c.permalink),
      Depth: depth ?? "", Comment_id: c.id, Parent_id: (c.parent_id || "").split("_").pop(),
    });
    for (const kid of byParent.get(name) || []) emit(kid, depth == null ? null : depth + 1, main, reply);
  }
  for (const name of byParent.get(post.name) || []) emit(name, 1);
  // Comments whose parent was never saved: depth unknown
  for (const [parent, kids] of byParent)
    if (parent !== post.name && !comments.has(parent)) for (const name of kids) emit(name, null);
  return rows;
}

// Stubs still unfilled after merging: estimated missing comments and the links that would fill them.
function openGaps(t) {
  const { post, comments } = t;
  const hasChildren = new Set([...comments.values()].map(c => c.parent_id));
  const stem = fullUrl(post.permalink).replace(/\/$/, "");
  let missing = 0;
  const links = new Set(), seen = new Set();
  for (const s of t.stubs) {
    const parent = s.parent_id || "", children = s.children || [];
    const key = parent + "|" + children.join(",");  // the same stub arrives again when a page is re-added
    if (seen.has(key)) continue;
    seen.add(key);
    const kids = children.filter(k => !comments.has("t1_" + k));
    if (s.id === "_") { // "continue this thread"
      if (hasChildren.has(parent)) continue;
      missing += 1;
      links.add(`${stem}/${parent.split("_").pop()}.json${QUERY}`);
    } else if (kids.length) {
      missing += kids.length === children.length ? Math.max(s.count || 0, kids.length) : kids.length;
      if (parent.startsWith("t1_")) links.add(`${stem}/${parent.split("_").pop()}.json${QUERY}`);
      else for (const k of kids) links.add(`${stem}/${k}.json${QUERY}`);
    }
  }
  return { missing, links: [...links] };
}

// ---------- YouTube ----------

// The YouTube Data API key used when Grab settings has none. Anyone with a copy of the extension can use it, so share it with care.
const YT_API_KEY = "AIzaSyD5MSAK5r8KXDNPN_tnBFA1603_doJvLyw";
const YT_API = "https://www.googleapis.com/youtube/v3/";
// Errors that will hit every video, so fetching stops instead of moving on.
const YT_FATAL = new Set(["quotaExceeded", "dailyLimitExceeded", "keyInvalid", "keyExpired", "accessNotConfigured", "ipRefererBlocked", "network"]);

function ytError(reason, message, status) {
  const msg = message || "";
  let text, fatal = YT_FATAL.has(reason);
  if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") text = "Your daily YouTube quota is used up. It resets at midnight US Pacific time; what was fetched is kept.";
  else if (reason === "keyInvalid" || /api key not valid/i.test(msg)) { text = "That API key isn't valid. Check it was copied in full."; fatal = true; }
  else if (reason === "keyExpired" || /api key expired/i.test(msg)) { text = "That API key has expired. Create a new one in Google Cloud > Credentials."; fatal = true; }
  else if (reason === "accessNotConfigured" || /has not been used in project|is disabled/i.test(msg)) { text = "The YouTube Data API isn't enabled for this key's project. Enable it in Google Cloud > APIs & Services > Library."; fatal = true; }
  else if (/referer|referrer|ip address/i.test(msg)) { text = "This key has website or IP restrictions that block this page. Remove them in Google Cloud > Credentials."; fatal = true; }
  else if (reason === "commentsDisabled") text = "Comments are turned off on this video.";
  else if (reason === "videoNotFound" || status === 404) text = "Video not found (private, deleted or a wrong link).";
  else text = msg || `YouTube returned an error (${status}).`;
  const e = new Error(text);
  e.reason = reason; e.fatal = fatal;
  return e;
}

async function ytGet(fetchFn, path, params, key, signal) {
  const url = YT_API + path + "?" + new URLSearchParams({ ...params, key });
  let res;
  try { res = await fetchFn(url, { signal }); }
  catch (e) {
    if (e.name === "AbortError") throw e;
    throw ytError("network", "Couldn't reach YouTube. Check your internet connection.", 0);
  }
  let body = {};
  try { body = await res.json(); } catch {}
  if (!res.ok) {
    const err = body.error || {};
    throw ytError((err.errors && err.errors[0] && err.errors[0].reason) || "", err.message, res.status);
  }
  return body;
}

function ytComment(s, id, parentId, replyCount) {
  return {
    id, parentId: parentId || "", author: s.authorDisplayName || "",
    authorChannelId: (s.authorChannelId && s.authorChannelId.value) || "",
    text: s.textOriginal ?? s.textDisplay ?? "", likes: s.likeCount ?? "",
    publishedAt: s.publishedAt || "", replyCount: replyCount ?? "",
  };
}

// Runs fn over items, a few at a time.
async function pool(items, limit, fn) {
  let i = 0;
  const worker = async () => { while (i < items.length) await fn(items[i++]); };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// Fetches one video, every comment and every reply into a thread object.
// onThread(t) is called as soon as the video details arrive, so a stopped fetch still keeps what it got.
async function ytFetchVideo(fetchFn, videoId, key, { signal, onThread = () => {}, onProgress = () => {} } = {}) {
  const v = await ytGet(fetchFn, "videos", { part: "snippet,statistics", id: videoId }, key, signal);
  const item = v.items && v.items[0];
  if (!item) throw ytError("videoNotFound", "", 404);
  const sn = item.snippet || {}, st = item.statistics || {}, th = sn.thumbnails || {};
  const thumb = th.maxres || th.standard || th.high || th.medium || th.default || {};
  const t = {
    platform: "youtube", complete: false, note: "", comments: new Map(),
    video: {
      id: videoId, title: sn.title || "", channel: sn.channelTitle || "", channelId: sn.channelId || "",
      description: sn.description || "", publishedAt: sn.publishedAt || "", thumbnail: thumb.url || "",
      views: st.viewCount ?? "", likes: st.likeCount ?? "", commentCount: st.commentCount ?? "",
    },
  };
  onThread(t);

  // Top-level comments, 100 per page. Threads with more replies than the 5 included are fetched after.
  const needReplies = [];
  let pageToken = "";
  try {
    do {
      const page = await ytGet(fetchFn, "commentThreads", {
        part: "snippet,replies", videoId, maxResults: 100, textFormat: "plainText", ...(pageToken ? { pageToken } : {}),
      }, key, signal);
      for (const th of page.items || []) {
        const top = th.snippet.topLevelComment, total = th.snippet.totalReplyCount || 0;
        t.comments.set(top.id, ytComment(top.snippet, top.id, "", total));
        const included = (th.replies && th.replies.comments) || [];
        for (const r of included) t.comments.set(r.id, ytComment(r.snippet, r.id, top.id));
        if (total > included.length) needReplies.push(top.id);
      }
      pageToken = page.nextPageToken || "";
      onProgress(t);
    } while (pageToken);
  } catch (e) {
    if (e.reason !== "commentsDisabled") throw e;
    t.note = "comments off";
    t.complete = true;
    onProgress(t);
    return t;
  }

  await pool(needReplies, 4, async parentId => {
    let token = "";
    do {
      const page = await ytGet(fetchFn, "comments", {
        part: "snippet", parentId, maxResults: 100, textFormat: "plainText", ...(token ? { pageToken: token } : {}),
      }, key, signal);
      for (const r of page.items || []) t.comments.set(r.id, ytComment(r.snippet, r.id, parentId));
      token = page.nextPageToken || "";
      onProgress(t);
    } while (token);
  });
  t.complete = true;
  onProgress(t);
  return t;
}

const ytWhen = iso => iso ? iso.slice(0, 19).replace("T", " ") : "";
const ytVideoUrl = id => `https://www.youtube.com/watch?v=${id}`;
const ytCommentUrl = (videoId, commentId) => `${ytVideoUrl(videoId)}&lc=${commentId}`;
const ytImages = text => [...new Set(((text || "").match(IMAGE_URL) || []).filter(looksLikeImage))].join("\n");

// Top-level comments in fetched order (newest first); replies oldest first, as YouTube shows them.
function ytTree(t) {
  const top = [], replies = new Map();
  for (const c of t.comments.values()) {
    if (!c.parentId) { top.push(c); continue; }
    if (!replies.has(c.parentId)) replies.set(c.parentId, []);
    replies.get(c.parentId).push(c);
  }
  for (const list of replies.values()) list.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  return { top, replies };
}

function ytLeanRows(t) {
  const v = t.video, rows = [], { top, replies } = ytTree(t);
  rows.push({
    ID: v.id, Type: "video", Video_ID: v.id, Parent_ID: "", Depth: 0, Channel: v.channel, Author: v.channel,
    Is_Creator: "yes", Likes: v.likes, Replies: v.commentCount, Views: v.views, Time: ytWhen(v.publishedAt),
    Title: v.title, Text: v.description, Media: v.thumbnail, Link: ytVideoUrl(v.id),
  });
  const row = (c, depth, n) => ({
    ID: c.id, Type: depth === 1 ? "comment" : "reply", Video_ID: v.id, Parent_ID: c.parentId || v.id, Depth: depth,
    Channel: v.channel, Author: c.author, Is_Creator: c.authorChannelId && c.authorChannelId === v.channelId ? "yes" : "",
    Likes: c.likes, Replies: n, Views: "", Time: ytWhen(c.publishedAt), Title: "", Text: c.text,
    Media: ytImages(c.text), Link: ytCommentUrl(v.id, c.id),
  });
  for (const c of top) {
    const kids = replies.get(c.id) || [];
    rows.push(row(c, 1, c.replyCount === "" ? kids.length : c.replyCount));
    for (const r of kids) rows.push(row(r, 2, 0));
  }
  return rows;
}

function ytWideRows(t, repeat) {
  const v = t.video, rows = [], { top, replies } = ytTree(t);
  const videoId = { Channel: v.channel, Video_title: v.title };
  const videoCells = {
    ...videoId, Video_likes: v.likes, Video_views: v.views, Video_description: v.description,
    Number_of_comments: v.commentCount, Video_thumbnail: v.thumbnail, Video_url: ytVideoUrl(v.id), Video_time: ytWhen(v.publishedAt),
  };
  const mainCells = c => ({
    Main_comment_author: c.author, Main_comment_post_time: ytWhen(c.publishedAt), Main_comment_likes: c.likes,
    Main_comment_text: c.text, Main_comment_image: ytImages(c.text),
  });
  const replyCells = c => ({
    Reply_user: c.author, Reply_text: c.text, Reply_likes: c.likes, Reply_time: ytWhen(c.publishedAt), Reply_image: ytImages(c.text),
  });
  if (!repeat || top.length === 0)
    rows.push({ ...videoCells, Comment_link: ytVideoUrl(v.id), Depth: 0, Comment_id: v.id, Parent_id: "" });
  for (const c of top) {
    rows.push({ ...(repeat ? videoCells : videoId), ...mainCells(c), Comment_link: ytCommentUrl(v.id, c.id), Depth: 1, Comment_id: c.id, Parent_id: v.id });
    for (const r of replies.get(c.id) || [])
      rows.push({ ...(repeat ? { ...videoCells, ...mainCells(c) } : videoId), ...replyCells(r), Comment_link: ytCommentUrl(v.id, r.id), Depth: 2, Comment_id: r.id, Parent_id: c.id });
  }
  return rows;
}

// ---------- Amazon ----------

const AMZ_SOURCE = "comments-to-csv/amazon";


// Adds one grab (a page of reviews from the bookmark) to the store, merging with earlier grabs of the same product.
function addAmazon(store, data, keyOverride) {
  if (!data || data.source !== AMZ_SOURCE || !Array.isArray(data.reviews)) throw new Error("That is not review data from the Grab reviews bookmark.");
  const p = data.product || {};
  const asin = (p.asin || "").toUpperCase();
  const key = keyOverride || "amz_" + (asin || "page:" + (p.title || data.page || "unknown"));
  let t = store.get(key);
  if (!t) store.set(key, t = { platform: "amazon", complete: true, reviews: new Map(),
    product: { asin, host: "", title: "", rating: "", ratingCount: "", image: "" } });
  for (const f of ["host", "title", "rating", "ratingCount", "image"]) if (p[f] !== "" && p[f] != null) t.product[f] = p[f];
  let added = 0;
  for (const r of data.reviews) {
    const id = r.id || [r.author, r.title, r.date].join("|");
    if (t.reviews.has(id)) continue;
    t.reviews.set(id, { ...r, id });
    added++;
  }
  return { t, added };
}

// "Reviewed in Australia on 3 March 2025" -> country + 2025-03-03. Dates that don't parse (other languages) stay as written.
function amzDate(s) {
  s = (s || "").trim();
  const m = s.match(/^Reviewed in (?:the )?(.+?) on (.+)$/i);
  const raw = m ? m[2] : s, d = new Date(raw);
  const pad = n => String(n).padStart(2, "0");
  return { country: m ? m[1] : "", time: raw && !isNaN(d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : raw };
}

const amzProductUrl = p => p.asin ? `https://www.${p.host || "amazon.com"}/dp/${p.asin}` : "";

function amzLeanRows(t) {
  const p = t.product, pid = p.asin, rows = [];
  rows.push({
    ID: pid, Type: "product", Product_ID: pid, Parent_ID: "", Depth: 0, Store: p.host, Author: "", Verified: "",
    Rating: p.rating, Helpful: "", Total_ratings: p.ratingCount, Time: "", Title: p.title, Text: "", Variant: "", Country: "",
    Media: p.image, Link: amzProductUrl(p),
  });
  for (const r of t.reviews.values()) {
    const d = amzDate(r.date);
    rows.push({
      ID: r.id, Type: "review", Product_ID: pid, Parent_ID: pid, Depth: 1, Store: p.host, Author: r.author || "",
      Verified: r.verified ? "yes" : "", Rating: r.rating ?? "", Helpful: r.helpful ?? "", Total_ratings: "", Time: d.time,
      Title: r.title || "", Text: r.text || "", Variant: r.variant || "", Country: d.country, Media: (r.images || []).join("\n"), Link: r.link || "",
    });
  }
  return rows;
}

function amzWideRows(t, repeat) {
  const p = t.product, rows = [];
  const productId = { Store: p.host, Product_title: p.title };
  const productCells = { ...productId, Product_rating: p.rating, Total_ratings: p.ratingCount, Product_image: p.image, Product_url: amzProductUrl(p) };
  if (!repeat || t.reviews.size === 0)
    rows.push({ ...productCells, Review_link: amzProductUrl(p), Depth: 0, Review_id: p.asin, Parent_id: "" });
  for (const r of t.reviews.values()) {
    const d = amzDate(r.date);
    rows.push({
      ...(repeat ? productCells : productId),
      Review_link: r.link || "", Review_author: r.author || "", Review_time: d.time, Review_rating: r.rating ?? "",
      Review_title: r.title || "", Review_text: r.text || "", Review_image: (r.images || []).join("\n"),
      Verified: r.verified ? "yes" : "", Helpful: r.helpful ?? "", Variant: r.variant || "", Country: d.country,
      Depth: 1, Review_id: r.id, Parent_id: p.asin,
    });
  }
  return rows;
}

// ---------- TikTok ----------

const TT_SOURCE = "comments-to-csv/tiktok";

// A TikTok video link -> { user, id }, or null.
function tiktokLink(token) {
  const m = token.match(/tiktok\.com\/(?:@([\w.-]*)\/(?:video|photo)\/|v\/|embed\/(?:v2\/)?)(\d{15,21})/i);
  return m ? { user: m[1] || "", id: m[2] } : null;
}

// Adds one grab (a video's comments from the bookmark) to the store, merging with earlier grabs of the same video.
function addTikTok(store, data, keyOverride) {
  if (!data || data.source !== TT_SOURCE || !Array.isArray(data.comments)) throw new Error("That is not comment data from the Grab bookmark.");
  const v = data.video || {};
  const key = keyOverride || "tt_" + (v.id || v.url || "unknown");
  let t = store.get(key);
  if (!t) store.set(key, t = { platform: "tiktok", complete: true, comments: new Map(), video: { id: v.id || "", url: "", title: "" } });
  for (const f of ["url", "author", "authorName", "caption", "likes", "commentCount", "shares", "saves", "views", "publishedAt", "cover"])
    if (v[f] !== "" && v[f] != null) t.video[f] = v[f];
  t.video.title = (t.video.caption || "").split("\n")[0].trim() || (t.video.author ? `@${t.video.author} video` : "TikTok video");
  let added = 0;
  for (const c of data.comments) {
    if (!c.id || t.comments.has(c.id)) continue;
    t.comments.set(c.id, c);
    added++;
  }
  return { t, added };
}

const ttVideoUrl = v => v.url || (v.id ? `https://www.tiktok.com/@${v.author || ""}/video/${v.id}` : "");

function ttTree(t) {
  const top = [], replies = new Map();
  for (const c of t.comments.values()) {
    if (!c.parentId) { top.push(c); continue; }
    if (!replies.has(c.parentId)) replies.set(c.parentId, []);
    replies.get(c.parentId).push(c);
  }
  return { top, replies };
}

function ttLeanRows(t) {
  const v = t.video, rows = [], { top, replies } = ttTree(t), url = ttVideoUrl(v);
  rows.push({
    ID: v.id, Type: "video", Video_ID: v.id, Parent_ID: "", Depth: 0, Creator: v.author || "", Author: v.author || "",
    Author_name: v.authorName || "", Is_Creator: "yes", Likes: v.likes ?? "", Replies: v.commentCount ?? "", Shares: v.shares ?? "",
    Views: v.views ?? "", Time: ytWhen(v.publishedAt), Text: v.caption || "", Media: v.cover || "", Link: url,
  });
  const row = (c, depth, n) => ({
    ID: c.id, Type: depth === 1 ? "comment" : "reply", Video_ID: v.id, Parent_ID: c.parentId || v.id, Depth: depth,
    Creator: v.author || "", Author: c.author || "", Author_name: c.name || "",
    Is_Creator: c.author && c.author === v.author ? "yes" : "", Likes: c.likes ?? "", Replies: n, Shares: "", Views: "",
    Time: ytWhen(c.time), Text: c.text || "", Media: ytImages(c.text), Link: url,
  });
  for (const c of top) {
    const kids = replies.get(c.id) || [];
    rows.push(row(c, 1, c.replyCount === "" || c.replyCount == null ? kids.length : c.replyCount));
    for (const r of kids) rows.push(row(r, 2, ""));
  }
  return rows;
}

function ttWideRows(t, repeat) {
  const v = t.video, rows = [], { top, replies } = ttTree(t), url = ttVideoUrl(v);
  const videoId = { Creator: v.author || "", Video_caption: v.caption || "" };
  const videoCells = {
    ...videoId, Video_likes: v.likes ?? "", Video_views: v.views ?? "", Video_shares: v.shares ?? "",
    Number_of_comments: v.commentCount ?? "", Video_cover: v.cover || "", Video_url: url, Video_time: ytWhen(v.publishedAt),
  };
  const mainCells = c => ({ Main_comment_author: c.author || c.name || "", Main_comment_post_time: ytWhen(c.time), Main_comment_likes: c.likes ?? "", Main_comment_text: c.text || "" });
  const replyCells = c => ({ Reply_user: c.author || c.name || "", Reply_text: c.text || "", Reply_likes: c.likes ?? "", Reply_time: ytWhen(c.time) });
  if (!repeat || top.length === 0) rows.push({ ...videoCells, Depth: 0, Comment_id: v.id, Parent_id: "" });
  for (const c of top) {
    rows.push({ ...(repeat ? videoCells : videoId), ...mainCells(c), Depth: 1, Comment_id: c.id, Parent_id: v.id });
    for (const r of replies.get(c.id) || [])
      rows.push({ ...(repeat ? { ...videoCells, ...mainCells(c) } : videoId), ...replyCells(r), Depth: 2, Comment_id: r.id, Parent_id: c.id });
  }
  return rows;
}

// ---------- Trustpilot ----------

const TP_SOURCE = "comments-to-csv/trustpilot";

// A Trustpilot company link -> { host, id } (id is the company's domain, as Trustpilot uses it), or null.
function trustpilotLink(token) {
  const m = token.match(/(?:\/\/|^)((?:[a-z]{2}|www)\.)?trustpilot\.com\/review\/([^\s\/?#]+)/i);
  return m ? { host: ((m[1] || "www.") + "trustpilot.com").toLowerCase(), id: decodeURIComponent(m[2]).toLowerCase() } : null;
}

// Adds one grab to the store, merging with earlier grabs of the same company.
function addTrustpilot(store, data, keyOverride) {
  if (!data || data.source !== TP_SOURCE || !Array.isArray(data.reviews)) throw new Error("That is not review data from the Grab bookmark.");
  const c = data.company || {};
  const key = keyOverride || "tp_" + (c.id || "unknown");
  let t = store.get(key);
  if (!t) store.set(key, t = { platform: "trustpilot", complete: true, reviews: new Map(), company: { id: c.id || "", name: "", url: "" } });
  for (const f of ["host", "name", "trustScore", "stars", "reviewCount", "website", "url"]) if (c[f] !== "" && c[f] != null) t.company[f] = c[f];
  t.company.title = t.company.name || t.company.id;
  let added = 0;
  for (const r of data.reviews) {
    if (!r.id || t.reviews.has(r.id)) continue;
    t.reviews.set(r.id, r);
    added++;
  }
  return { t, added };
}

// Trustpilot dates are ISO timestamps; date of experience is a date (or text when read off a card).
const tpWhen = s => /^\d{4}-\d{2}-\d{2}T/.test(s || "") ? ytWhen(s) : (s || "");
const tpDay = s => /^\d{4}-\d{2}-\d{2}/.test(s || "") ? s.slice(0, 10) : (s || "");

function tpLeanRows(t) {
  const c = t.company, rows = [];
  rows.push({
    ID: c.id, Type: "company", Company_ID: c.id, Parent_ID: "", Depth: 0, Company: c.name || c.id, Author: "", Verified: "",
    Rating: c.trustScore ?? "", Likes: "", Total_reviews: c.reviewCount ?? "", Time: "", Experience_date: "", Title: c.name || "",
    Text: "", Country: "", Language: "", Link: c.url || "",
  });
  for (const r of t.reviews.values()) {
    rows.push({
      ID: r.id, Type: "review", Company_ID: c.id, Parent_ID: c.id, Depth: 1, Company: c.name || c.id, Author: r.author || "",
      Verified: r.verified ? "yes" : "", Rating: r.rating ?? "", Likes: r.likes ?? "", Total_reviews: "", Time: tpWhen(r.published),
      Experience_date: tpDay(r.experienced), Title: r.title || "", Text: r.text || "", Country: r.country || "", Language: r.language || "", Link: r.link || "",
    });
    if (r.reply) rows.push({
      ID: r.id + "-reply", Type: "reply", Company_ID: c.id, Parent_ID: r.id, Depth: 2, Company: c.name || c.id, Author: c.name || c.id,
      Verified: "", Rating: "", Likes: "", Total_reviews: "", Time: tpWhen(r.reply.time), Experience_date: "", Title: "", Text: r.reply.text || "",
      Country: "", Language: "", Link: r.link || "",
    });
  }
  return rows;
}

function tpWideRows(t, repeat) {
  const c = t.company, rows = [];
  const companyId = { Company: c.name || c.id, Company_ID: c.id };
  const companyCells = { ...companyId, TrustScore: c.trustScore ?? "", Total_reviews: c.reviewCount ?? "", Company_url: c.url || "", Company_website: c.website || "" };
  if (!repeat || t.reviews.size === 0) rows.push({ ...companyCells, Review_link: c.url || "", Depth: 0, Review_id: c.id, Parent_id: "" });
  for (const r of t.reviews.values()) {
    rows.push({
      ...(repeat ? companyCells : companyId),
      Review_link: r.link || "", Review_author: r.author || "", Review_time: tpWhen(r.published), Experience_date: tpDay(r.experienced),
      Review_rating: r.rating ?? "", Review_title: r.title || "", Review_text: r.text || "", Verified: r.verified ? "yes" : "",
      Likes: r.likes ?? "", Country: r.country || "", Language: r.language || "", Author_reviews: r.authorReviews ?? "",
      Company_reply: r.reply ? r.reply.text : "", Company_reply_time: r.reply ? tpWhen(r.reply.time) : "",
      Depth: 1, Review_id: r.id, Parent_id: c.id,
    });
  }
  return rows;
}

// ---------- Ulta ----------

const ULTA_SOURCE = "comments-to-csv/ulta";

// An Ulta product link -> { id, slug, url }, or null. The id is the product's own (pimprod…, xlsImpprod…), which is
// also the id Ulta's review service (PowerReviews) files its reviews under.
function ultaLink(token) {
  const m = token.match(/(?:\/\/|^)(?:www\.|m\.)?ulta\.com\/(?:p\/([^\s?#]*?)-?((?:pim|xlsimp)prod\d+)(?![a-z0-9])|[^\s]*?[?&]productid=((?:pim|xlsimp)prod\d+))/i);
  if (!m) return null;
  const id = m[2] || m[3];
  const slug = ((m[1] || "").replace(/-$/, "") || "product") + "-" + id;
  return { id, slug, url: `https://www.ulta.com/p/${slug}` };
}

// Adds one grab to the store, merging with earlier grabs of the same product.
function addUlta(store, data, keyOverride) {
  if (!data || data.source !== ULTA_SOURCE || !Array.isArray(data.reviews)) throw new Error("That is not Ulta review data.");
  const p = data.product || {};
  const key = keyOverride || "ulta_" + (p.id || "unknown");
  let t = store.get(key);
  if (!t) store.set(key, t = { platform: "ulta", complete: true, reviews: new Map(), product: { id: p.id || "", title: "", url: "" } });
  for (const f of ["title", "brand", "rating", "reviewCount", "recommended", "image", "url"]) if (p[f] !== "" && p[f] != null) t.product[f] = p[f];
  let added = 0;
  for (const r of data.reviews) {
    if (!r.id || t.reviews.has(r.id)) continue;
    t.reviews.set(r.id, r);
    added++;
  }
  return { t, added };
}

const ultaUrl = p => p.url || (p.id ? `https://www.ulta.com/p/${p.id}` : "");
const ultaTitle = p => [p.brand, p.title].filter(Boolean).join(" ") || p.id;

function ultaLeanRows(t) {
  const p = t.product, url = ultaUrl(p), rows = [];
  rows.push({
    ID: p.id, Type: "product", Product_ID: p.id, Parent_ID: "", Depth: 0, Brand: p.brand || "", Author: "", Verified: "",
    Rating: p.rating ?? "", Helpful: "", Total_reviews: p.reviewCount ?? "", Time: "", Title: p.title || "", Text: "",
    Recommends: p.recommended ?? "", Location: "", Details: "", Media: p.image || "", Link: url,
  });
  for (const r of t.reviews.values()) {
    rows.push({
      ID: r.id, Type: "review", Product_ID: p.id, Parent_ID: p.id, Depth: 1, Brand: p.brand || "", Author: r.author || "",
      Verified: r.verified ? "yes" : "", Rating: r.rating ?? "", Helpful: r.helpful ?? "", Total_reviews: "", Time: tpWhen(r.published),
      Title: r.title || "", Text: r.text || "", Recommends: r.recommends || "", Location: r.location || "", Details: r.details || "",
      Media: (r.images || []).join("\n"), Link: r.link || url,
    });
    if (r.reply) rows.push({
      ID: r.id + "-reply", Type: "reply", Product_ID: p.id, Parent_ID: r.id, Depth: 2, Brand: p.brand || "", Author: r.reply.author || p.brand || "",
      Verified: "", Rating: "", Helpful: "", Total_reviews: "", Time: tpWhen(r.reply.time), Title: "", Text: r.reply.text || "",
      Recommends: "", Location: "", Details: "", Media: "", Link: r.link || url,
    });
  }
  return rows;
}

function ultaWideRows(t, repeat) {
  const p = t.product, url = ultaUrl(p), rows = [];
  const productId = { Brand: p.brand || "", Product_title: p.title || "" };
  const productCells = { ...productId, Product_rating: p.rating ?? "", Total_reviews: p.reviewCount ?? "", Product_image: p.image || "", Product_url: url };
  if (!repeat || t.reviews.size === 0) rows.push({ ...productCells, Review_link: url, Depth: 0, Review_id: p.id, Parent_id: "" });
  for (const r of t.reviews.values()) {
    rows.push({
      ...(repeat ? productCells : productId),
      Review_link: r.link || url, Review_author: r.author || "", Review_time: tpWhen(r.published), Review_rating: r.rating ?? "",
      Review_title: r.title || "", Review_text: r.text || "", Review_image: (r.images || []).join("\n"), Verified: r.verified ? "yes" : "",
      Helpful: r.helpful ?? "", Not_helpful: r.notHelpful ?? "", Recommends: r.recommends || "", Location: r.location || "",
      Details: r.details || "", Syndicated_from: r.syndicated || "",
      Brand_reply: r.reply ? r.reply.text : "", Brand_reply_time: r.reply ? tpWhen(r.reply.time) : "",
      Depth: 1, Review_id: r.id, Parent_id: p.id,
    });
  }
  return rows;
}

function toCsv(rows, COLUMNS) {
  const cell = v => { v = String(v ?? ""); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  return "﻿" + [COLUMNS, ...rows.map(r => COLUMNS.map(c => r[c]))].map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

// ---------- extension additions ----------

const PLATFORMS = ["reddit", "youtube", "amazon", "tiktok", "trustpilot", "ulta"];
const NAMES = { reddit: "Reddit", youtube: "YouTube", amazon: "Amazon", tiktok: "TikTok", trustpilot: "Trustpilot", ulta: "Ulta" };
const SUBJECT_NOUN = { reddit: "thread", youtube: "video", amazon: "product", tiktok: "video", trustpilot: "company", ulta: "product" };
const ITEM_NOUN = { reddit: "comment", youtube: "comment", amazon: "review", tiktok: "comment", trustpilot: "review", ulta: "review" };

// Lean or Wide rows for one grabbed subject.
function buildRows(platform, t, layout, repeat) {
  const lean = layout !== "wide";
  switch (platform) {
    case "youtube": return lean ? ytLeanRows(t) : ytWideRows(t, repeat);
    case "amazon": return lean ? amzLeanRows(t) : amzWideRows(t, repeat);
    case "tiktok": return lean ? ttLeanRows(t) : ttWideRows(t, repeat);
    case "trustpilot": return lean ? tpLeanRows(t) : tpWideRows(t, repeat);
    case "ulta": return lean ? ultaLeanRows(t) : ultaWideRows(t, repeat);
    default: return lean ? leanRows(t) : threadRows(t, repeat);
  }
}

// Grabbed data holds Maps; extension storage holds JSON.
function packThread(t) {
  const o = {};
  for (const [k, v] of Object.entries(t)) o[k] = v instanceof Map ? { __map: [...v] } : v;
  return o;
}
function unpackThread(o) {
  const t = {};
  for (const [k, v] of Object.entries(o || {})) t[k] = v && Array.isArray(v.__map) ? new Map(v.__map) : v;
  return t;
}

// Title, item count and the platform's own total, for status lines.
function threadSummary(platform, t) {
  switch (platform) {
    case "youtube": return { title: t.video.title || t.video.id, items: t.comments.size, total: t.video.commentCount };
    case "amazon": return { title: t.product.title || t.product.asin, items: t.reviews.size, total: t.product.ratingCount };
    case "tiktok": return { title: t.video.title, items: t.comments.size, total: t.video.commentCount };
    case "trustpilot": return { title: t.company.title, items: t.reviews.size, total: t.company.reviewCount };
    case "ulta": return { title: ultaTitle(t.product), items: t.reviews.size, total: t.product.reviewCount };
    default: return { title: t.post.title || t.post.id, items: t.comments.size, total: t.post.num_comments, hidden: openGaps(t).missing };
  }
}

// What Reddit's "load more" stubs still hide: comment IDs to fetch in batches (morechildren),
// and "continue this thread" links that need their own page.
function redditMissing(t) {
  const ids = new Set(), links = new Set();
  const hasChildren = new Set([...t.comments.values()].map(c => c.parent_id));
  const stem = fullUrl(t.post.permalink).replace(/\/$/, "");
  for (const s of t.stubs) {
    const children = s.children || [];
    if (s.id === "_" || !children.length) {
      const parent = s.parent_id || "";
      if (parent.startsWith("t1_") && !hasChildren.has(parent)) links.add(`${stem}/${parent.slice(3)}.json${QUERY}`);
      continue;
    }
    for (const k of children) if (!t.comments.has("t1_" + k)) ids.add(k);
  }
  return { ids: [...ids], links: [...links] };
}

// One CSV for every platform: the Lean rows mapped onto shared columns, with a Platform column.
// Is_owner marks the subject owner's own voice (a creator replying under their video, a company answering a review).
const UNIFIED_COLUMNS = [
  "Platform", "Source_ID", "Source_title", "Community", "ID", "Type", "Parent_ID", "Depth", "Author", "Is_owner",
  "Rating", "Likes", "Replies", "Time", "Title", "Text", "Variant", "Country", "Verified", "Link",
];
const LEAN_SUBJECT_ID = { reddit: "Post_ID", youtube: "Video_ID", amazon: "Product_ID", tiktok: "Video_ID", trustpilot: "Company_ID", ulta: "Product_ID" };

function unifiedFromLean(platform, rows) {
  const sub = LEAN_SUBJECT_ID[platform], titles = {};
  const isSubject = r => String(r.Depth) === "0";
  for (const r of rows) if (isSubject(r)) titles[r[sub]] = r.Title || (r.Text || "").split("\n")[0].trim().slice(0, 100) || r.Company || r[sub];
  const community = r => ({
    reddit: r.Subreddit ? "r/" + r.Subreddit : "", youtube: r.Channel || "", tiktok: r.Creator ? "@" + r.Creator : "",
    amazon: r.Store || "", trustpilot: r.Company_ID || "", ulta: r.Brand || "",
  }[platform]);
  return rows.map(r => {
    const owner = platform === "trustpilot" || platform === "ulta" ? r.Type === "reply"
      : (platform === "youtube" || platform === "tiktok") && !isSubject(r) && r.Is_Creator === "yes";
    return {
      Platform: platform, Source_ID: r[sub] ?? "", Source_title: titles[r[sub]] || "", Community: community(r),
      ID: r.ID ?? "", Type: r.Type ?? "", Parent_ID: r.Parent_ID ?? "", Depth: r.Depth ?? "",
      Author: r.Author || r.Author_name || "", Is_owner: owner ? "yes" : "",
      Rating: r.Rating ?? "", Likes: r.Upvotes ?? r.Likes ?? r.Helpful ?? "", Replies: r.Replies ?? r.Total_ratings ?? r.Total_reviews ?? "",
      Time: r.Time ?? "", Title: isSubject(r) ? "" : r.Title ?? "", Text: r.Text ?? "",
      Variant: r.Variant ?? "", Country: r.Country ?? r.Location ?? "", Verified: r.Verified ?? "", Link: r.Link ?? "",
    };
  });
}

if (typeof module !== "undefined") module.exports = {
  QUERY, EXCEL_CELL_LIMIT, COLUMN_SETS, youtubeId, amazonLink, parseLink, storeKey, walk, addThread, leanRows, threadRows,
  openGaps, YT_API_KEY, ytGet, ytFetchVideo, ytLeanRows, ytWideRows, AMZ_SOURCE, addAmazon, amzDate, amzLeanRows, amzWideRows,
  TT_SOURCE, tiktokLink, addTikTok, ttLeanRows, ttWideRows, TP_SOURCE, trustpilotLink, addTrustpilot, tpLeanRows, tpWideRows,
  ULTA_SOURCE, ultaLink, addUlta, ultaLeanRows, ultaWideRows,
  toCsv, PLATFORMS, NAMES, SUBJECT_NOUN, ITEM_NOUN, buildRows, packThread, unpackThread, threadSummary, redditMissing,
  UNIFIED_COLUMNS, unifiedFromLean,
};

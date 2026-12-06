// The code that runs inside the worker tab. The service worker passes each function to
// chrome.scripting.executeScript, which sends only that function's source, so every one must be self-contained.
// They are the old Grab bookmark's grabbers without the overlay and the clipboard: progress goes to
// window.__ctcProgress (the service worker reads it) and they stop early, keeping what they have, when the
// service worker sets window.__ctcStop.

// Fetches Reddit .json pages (threads, "continue this thread" pages or morechildren batches) from a reddit.com tab,
// so they carry the user's login. Returns one result per URL, trimmed to the fields the CSV uses.
async function redditFetch(urls) {
  window.__ctcStop = false;
  var POST = ["id", "name", "subreddit", "author", "score", "num_comments", "created_utc", "title", "selftext", "permalink", "url", "is_self", "post_hint", "media_metadata", "gallery_data"];
  var COMMENT = ["id", "name", "parent_id", "author", "score", "created_utc", "body", "permalink", "media_metadata"];
  var pick = function (d, keys) { var o = {}; keys.forEach(function (k) { if (d[k] !== undefined) o[k] = d[k]; }); return o; };
  var slim = function (children) {
    return (children || []).map(function (c) {
      var d = c.data || {};
      if (c.kind === "t1") {
        var o = pick(d, COMMENT);
        o.replies = d.replies && typeof d.replies === "object" ? { data: { children: slim(d.replies.data.children) } } : "";
        return { kind: "t1", data: o };
      }
      if (c.kind === "more") return { kind: "more", data: pick(d, ["id", "parent_id", "children", "count"]) };
      if (c.kind === "t3") return { kind: "t3", data: pick(d, POST) };
      return null;
    }).filter(Boolean);
  };
  var out = [];
  for (var i = 0; i < urls.length && !window.__ctcStop; i++) {
    var url = urls[i];
    window.__ctcProgress = urls.length > 1 ? "Hidden comments: page " + (i + 1) + " of " + urls.length : "Reading the thread";
    var res;
    try { res = await fetch(url, { credentials: "include", headers: { Accept: "application/json" } }); }
    catch (e) { out.push({ url: url, error: "network" }); continue; }
    if (res.status === 429) { out.push({ url: url, error: "rate" }); break; }
    if (res.status === 401 || res.status === 403) { out.push({ url: url, error: "refused" }); break; }
    if (res.status === 404) { out.push({ url: url, error: "not found" }); continue; }
    if (!res.ok) { out.push({ url: url, error: "HTTP " + res.status }); continue; }
    var j;
    try { j = JSON.parse(await res.text()); } catch (e) { out.push({ url: url, error: "not json" }); continue; }
    if (Array.isArray(j)) out.push({ url: url, data: j.map(function (l) { return { data: { children: slim(l && l.data && l.data.children) } }; }) });
    else if (j && j.json && j.json.data) out.push({ url: url, things: slim(j.json.data.things) });
    else out.push({ url: url, error: "unexpected reply" });
    if (i < urls.length - 1) await new Promise(function (r) { setTimeout(r, 900 + Math.random() * 900); });
  }
  return out;
}

// Reads which product an Amazon page is (used for amzn.to / a.co short links after they redirect).
function amazonProbe() {
  var a = (location.pathname.match(/\/(?:product-reviews|dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i) || [])[1] ||
    ((document.querySelector('link[rel="canonical"]') || {}).href || "").match(/\/(?:dp|product-reviews)\/([A-Z0-9]{10})/i)?.[1] ||
    (document.querySelector("#ASIN") || {}).value || "";
  return { asin: a.toUpperCase(), host: location.hostname.replace(/^www\./, ""), signin: /\/ap\/signin/.test(location.pathname) };
}

// Runs on one Amazon star list (the tab is already on /product-reviews/<ASIN>/?filterByStar=...). Checks the star
// filter really applied (falling back to the page's own dropdown), then clicks "Show more reviews" until it has
// quota reviews of that star or there are no more.
async function amazonStar(want, label, quota, value) {
  window.__ctcStop = false;
  var stopped = function () { return !!window.__ctcStop; };
  var say = function (t) { window.__ctcProgress = t; };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var REVIEW = '[data-hook="review"]';
  if (/\/ap\/signin/.test(location.pathname)) return { signin: true };
  if (document.querySelector('form[action*="validateCaptcha"], #captchacharacters')) return { captcha: true };
  for (var w = 0; w < 12000 && !stopped() && !document.querySelector(REVIEW); w += 300) await sleep(300);

  var count = function (d) { return d.querySelectorAll(REVIEW).length; };
  var visible = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  var txt = function (e) { return e ? (e.innerText || e.textContent || "").replace(/[ \t ]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() : ""; };
  var clean = function (e, drop, sep) {
    if (!e) return "";
    var c = e.cloneNode(true);
    c.querySelectorAll(drop).forEach(function (x) { x.replaceWith(sep || ""); });
    c.querySelectorAll("br").forEach(function (x) { x.replaceWith("\n"); });
    return c.textContent.replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").trim();
  };
  var num = function (s) { var m = String(s || "").replace(/(\d)[,.\s ](?=\d{3}(\D|$))/g, "$1").match(/\d+/); return m ? Number(m[0]) : ""; };
  var stars = function (e) {
    if (!e) return "";
    var m = (e.textContent || "").match(/(\d+(?:[.,]\d)?)/);
    if (m) return Number(m[1].replace(",", "."));
    m = String(e.className || "").match(/a-star-(?:mini-)?(\d)(?:-(\d))?/);
    return m ? Number(m[1] + (m[2] ? "." + m[2] : "")) : "";
  };
  var helpful = function (s) { if (!s) return ""; if (/^(one|a|an|1)\s/i.test(s)) return 1; return num(s); };
  var findMore = function (d) {
    var hooked = d.querySelector('[data-hook="show-more-button"]');
    if (hooked && visible(hooked)) return hooked;
    var els = d.querySelectorAll('button, input[type="submit"], a, .a-button');
    for (var i = 0; i < els.length; i++) {
      var e = els[i], t = (e.innerText || e.value || "").trim();
      if (!/^(show|see|load|view)\s+(\d+\s+)?more\s+reviews?$/i.test(t) || !visible(e)) continue;
      if (e.tagName === "A") { var h = e.getAttribute("href") || ""; if (h && h !== "#" && h.indexOf("javascript:") !== 0) continue; }
      return e;
    }
    return null;
  };
  var product = function () {
    var q = function (s) { return document.querySelector(s); };
    var link = q('[data-hook="product-link"]');
    var a = (location.pathname.match(/\/(?:product-reviews|dp|gp\/product|gp\/aw\/d|gp\/aw\/cr)\/([A-Z0-9]{10})/i) || [])[1] ||
      (link && ((link.getAttribute("href") || "").match(/\/dp\/([A-Z0-9]{10})/i) || [])[1]) || (q("#ASIN") || {}).value || "";
    var img = q('[data-hook="cr-product-image"] img, img[data-hook="cr-product-image"], #landingImage');
    var canon = ((q('link[rel="canonical"]') || {}).href || "").match(/\/(?:dp|product-reviews)\/([A-Z0-9]{10})/i);
    var aliases = [];
    [(location.hash.match(/ctc=([A-Z0-9]{10})/i) || [])[1], a, link && ((link.getAttribute("href") || "").match(/\/dp\/([A-Z0-9]{10})/i) || [])[1], canon && canon[1]]
      .forEach(function (x) { if (x && aliases.indexOf(x.toUpperCase()) === -1) aliases.push(x.toUpperCase()); });
    return {
      asin: a.toUpperCase(), aliases: aliases, host: location.hostname.replace(/^www\./, ""),
      title: txt(link) || txt(q("#productTitle")) || document.title.replace(/^Amazon\.[^:]*:\s*/i, "").replace(/^Customer reviews:\s*/i, ""),
      rating: stars(q('[data-hook="rating-out-of-text"], [data-hook="average-star-rating"], #acrPopover')),
      ratingCount: num(txt(q('[data-hook="total-review-count"], #acrCustomerReviewText'))),
      image: img ? (img.getAttribute("data-old-hires") || img.src || "") : ""
    };
  };
  var collect = function (d) {
    var seen = {}, out = [];
    d.querySelectorAll(REVIEW).forEach(function (r) {
      var id = (r.id || r.getAttribute("data-review-id") || "").replace(/^customer_review(_foreign)?-/, "");
      var title = clean(r.querySelector('[data-hook="review-title"]'), "i, .a-icon-alt, .a-letter-space").replace(/^\d+(?:[.,]\d)? out of 5 stars\s*/i, "");
      var date = txt(r.querySelector('[data-hook="review-date"]'));
      var author = txt(r.querySelector(".a-profile-name"));
      if (!id) id = [author, title, date].join("|");
      if (seen[id]) return;
      seen[id] = 1;
      var text = txt(r.querySelector('[data-hook="review-body"]')).replace(/\s*(Read more|Read less|See more|See less)\s*$/i, "");
      var imgs = [];
      r.querySelectorAll('img[data-hook="review-image-tile"], [data-hook="review-image-tile"] img, img.review-image-tile, .review-image-tile-section img').forEach(function (i) {
        var u = i.getAttribute("data-src") || i.src;
        if (u) imgs.push(u.replace(/\._[A-Za-z0-9,_-]+_?\.(jpe?g|png|gif|webp)$/i, ".$1"));
      });
      var link = r.querySelector('a[data-hook="review-title"]');
      out.push({
        id: id, author: author,
        rating: stars(r.querySelector('[data-hook="review-star-rating"], [data-hook="cmps-review-star-rating"], i[class*="a-star"]')),
        title: title, date: date,
        verified: !!r.querySelector('[data-hook="avp-badge"], [data-hook="avp-badge-linkless"]'),
        variant: clean(r.querySelector('[data-hook="format-strip"], [data-hook="format-strip-linkless"]'), "i", "\n").split(/\s*\n\s*/).filter(Boolean).join(" | "),
        text: text,
        helpful: helpful(txt(r.querySelector('[data-hook="helpful-vote-statement"]'))),
        images: imgs.filter(function (u, n) { return imgs.indexOf(u) === n; }),
        link: link && link.getAttribute("href") ? new URL(link.getAttribute("href"), location.href).href : (/^R[A-Z0-9]+$/.test(id) ? location.origin + "/gp/customer-reviews/" + id : "")
      });
    });
    return out;
  };
  var RATING = '[data-hook="review-star-rating"], [data-hook="cmps-review-star-rating"], i[class*="a-star"]';
  var ratingOf = function (r) { var v = stars(r.querySelector(RATING)); return v === "" ? 0 : Math.round(v); };
  var matching = function (d, wanted) {
    var n = 0;
    d.querySelectorAll(REVIEW).forEach(function (r) { if (!wanted || ratingOf(r) === wanted) n++; });
    return n;
  };
  var filtered = function (d, wanted) {
    var rs = Array.prototype.slice.call(d.querySelectorAll(REVIEW), 0, 5);
    return !wanted || (rs.length > 0 && rs.every(function (r) { return ratingOf(r) === wanted; }));
  };
  var filterByDropdown = async function (d, v) {
    var sel = d.querySelector('select[name="filterByStar"], #star-count-dropdown');
    if (!sel || !sel.querySelector('option[value="' + v + '"]')) return false;
    var first = d.querySelector(REVIEW);
    sel.value = v;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    for (var t = 0; t < 15000 && !stopped(); t += 300) {
      await sleep(300);
      var now = d.querySelector(REVIEW);
      if (now && now !== first && (!first || !d.body.contains(first))) { await sleep(600); return true; }
    }
    return false;
  };
  var harvest = async function (d, q, lab, wanted) {
    var clicks = 0;
    while (!stopped() && clicks < 300) {
      var n = count(d), m = matching(d, wanted);
      say(lab + ": " + m + (q ? " of " + q : "") + " found");
      if (q && m >= q) break;
      var more = findMore(d);
      if (!more) break;
      var target = (more.matches(".a-button") && more.querySelector("input, button, a")) || more;
      target.click();
      clicks++;
      var waited = 0;
      while (!stopped() && count(d) <= n && waited < 15000) { await sleep(300); waited += 300; }
      if (count(d) <= n) break;
      await sleep(500 + Math.random() * 700);
    }
    var got = collect(d).filter(function (r) { return !wanted || Math.round(r.rating || 0) === wanted; });
    return q ? got.slice(0, q) : got;
  };

  var note = "";
  if (want && document.querySelector(REVIEW) && !filtered(document, want)) {
    say(label + ": applying the star filter on the page");
    if (!(await filterByDropdown(document, value)) || !filtered(document, want)) note = "filter ignored, kept matches only";
  }
  var reviews = await harvest(document, quota, label, want);
  return { product: product(), reviews: reviews, note: note };
}

// Runs on a Trustpilot company page. Fetches ?stars=S&page=N for each star level (keeping any other filter in the
// address) and reads the review data embedded in each page, falling back to the review cards.
async function trustpilotRun(stars, per) {
  window.__ctcStop = false;
  var stopped = function () { return !!window.__ctcStop; };
  var say = function (t) { window.__ctcProgress = t; };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var val = function (x) { return x === undefined || x === null ? "" : x; };
  var txt = function (e) { return e ? (e.innerText || e.textContent || "").trim() : ""; };
  var company = decodeURIComponent((location.pathname.match(/\/review\/([^\/?#]+)/) || [])[1] || "").toLowerCase();
  if (!company) return { error: "Not a Trustpilot company page" };
  var nextData = function (doc) {
    var s = doc.getElementById("__NEXT_DATA__");
    if (!s) return null;
    try { return JSON.parse(s.textContent).props.pageProps; } catch (e) { return null; }
  };
  var fromData = function (r) {
    var c = r.consumer || {}, d = r.dates || {}, rep = r.reply || null, ver = (r.labels && r.labels.verification) || {};
    return {
      id: String(r.id), author: c.displayName || "", country: c.countryCode || "", authorReviews: val(c.numberOfReviews),
      rating: val(r.rating), title: r.title || "", text: r.text || "", likes: val(r.likes), language: r.language || "",
      published: d.publishedDate || "", experienced: d.experiencedDate || "", verified: !!ver.isVerified,
      reply: rep && rep.message ? { text: rep.message, time: rep.publishedDate || "" } : null,
      link: location.origin + "/reviews/" + r.id
    };
  };
  var plain = function (e) {
    if (!e) return "";
    var c = e.cloneNode(true);
    c.querySelectorAll("br").forEach(function (x) { x.replaceWith("\n"); });
    c.querySelectorAll("p, div").forEach(function (x) { x.append("\n"); });
    return c.textContent.replace(/[ \t ]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  };
  var fromCards = function (doc) {
    return Array.prototype.map.call(doc.querySelectorAll("article[data-service-review-card-paper], article"), function (a) {
      var q = function (s) { return a.querySelector(s); };
      var rate = q("[data-service-review-rating]");
      var img = rate && rate.querySelector("img");
      var alt = ((img && img.alt) || "").match(/(\d)/);
      var rating = Number(rate && rate.getAttribute("data-service-review-rating")) || (alt ? Number(alt[1]) : "");
      var link = q('a[href*="/reviews/"]');
      var id = link ? ((link.getAttribute("href") || "").match(/\/reviews\/([0-9a-f]+)/i) || [])[1] || "" : "";
      var time = q("time[datetime]");
      var replyText = q("[data-service-review-business-reply-text-typography]");
      var replyTime = replyText && a.querySelectorAll("time[datetime]")[1];
      var title = plain(q("[data-service-review-title-typography]")), text = plain(q("[data-service-review-text-typography]"));
      if (!title && !text) return null;
      return {
        id: id || "card:" + Array.prototype.reduce.call(title + text, function (h, ch) { return (h * 31 + ch.charCodeAt(0)) >>> 0; }, 7).toString(36),
        author: txt(q("[data-consumer-name-typography]")), country: txt(q("[data-consumer-country-typography]")), authorReviews: "",
        rating: rating, title: title, text: text, likes: "", language: "",
        published: time ? time.getAttribute("datetime") : "", experienced: txt(q("[data-service-review-date-of-experience-typography]")).replace(/^Date of experience:\s*/i, ""),
        verified: /verified/i.test(txt(q("[data-review-label-tooltip-trigger], [data-service-review-label]"))),
        reply: replyText ? { text: plain(replyText), time: replyTime ? replyTime.getAttribute("datetime") : "" } : null,
        link: id ? location.origin + "/reviews/" + id : ""
      };
    }).filter(Boolean);
  };
  var pp0 = nextData(document) || {}, bu = pp0.businessUnit || {};
  var info = {
    id: company, host: location.hostname.replace(/^www\./, ""), name: bu.displayName || txt(document.querySelector("h1")).split("\n")[0] || company,
    trustScore: val(bu.trustScore), stars: val(bu.stars), reviewCount: val(bu.numberOfReviews), website: bu.websiteUrl || "",
    url: location.origin + "/review/" + company,
    aliases: [company, (location.hash.match(/ctc=([^&]+)/) || [])[1]].filter(function (x, i, a) { return x && a.indexOf(x) === i; }).map(function (x) { return decodeURIComponent(x).toLowerCase(); })
  };
  var page = async function (s, n) {
    var u = new URL(location.href);
    u.hash = ""; u.searchParams.delete("page"); u.searchParams.delete("stars");
    u.searchParams.set("stars", String(s));
    if (n > 1) u.searchParams.set("page", String(n));
    try {
      var res = await fetch(u.href, { credentials: "include" });
      if (res.status === 403 || res.status === 429) return { reviews: [], pages: 0, blocked: "rate" };
      if (!/\/review\//.test(res.url)) return { reviews: [], pages: 0, blocked: "login" };
      if (!res.ok) return { reviews: [], pages: 0 };
      var doc = new DOMParser().parseFromString(await res.text(), "text/html");
      var pp = nextData(doc);
      if (pp && Array.isArray(pp.reviews)) {
        var pg = (pp.filters && pp.filters.pagination) || {};
        return { reviews: pp.reviews.map(fromData), pages: Number(pg.totalPages) || 0 };
      }
      return { reviews: fromCards(doc), pages: 0 };
    } catch (e) { return null; }
  };
  var LABEL = { 5: "5★", 4: "4★", 3: "3★", 2: "2★", 1: "1★" };
  var all = [], seenAll = {}, lines = [], blocked = "";
  for (var i = 0; i < stars.length && !stopped() && !blocked; i++) {
    var s = stars[i], label = LABEL[s], got = [], seen = {}, note = "";
    for (var n = 1; n <= 1000 && !stopped(); n++) {
      say(label + ": page " + n + ", " + got.length + (per ? " of " + per : "") + " reviews");
      var r = await page(s, n);
      if (!r) { note = "a page failed to load"; break; }
      if (r.blocked) { blocked = r.blocked; note = r.blocked === "rate" ? "Trustpilot is limiting requests" : "Trustpilot wants you to log in for more"; break; }
      var fresh = r.reviews.filter(function (x) { if (seen[x.id]) return false; seen[x.id] = 1; return true; });
      fresh.forEach(function (x) { if (!x.rating) x.rating = s; });
      got = got.concat(fresh);
      if (!fresh.length || (per && got.length >= per) || (r.pages && n >= r.pages)) break;
      await sleep(500 + Math.random() * 600);
    }
    if (per) got = got.slice(0, per);
    got.forEach(function (x) { if (!seenAll[x.id]) { seenAll[x.id] = 1; all.push(x); } });
    lines.push(label + " " + got.length + (note ? " (" + note + ")" : ""));
  }
  return { company: info, reviews: all, report: lines.join(" · "), blocked: blocked };
}

// Runs in the TikTok page's own world (it needs the page's fetch). Reads the video's comment feed directly; if TikTok
// won't answer, scrolls the comments panel and opens replies, using the comment data the page itself loads
// (captured by content/tiktok-capture.js from the moment the page opened) and, last resort, what's on screen.
async function tiktokRun(max, replies) {
  window.__ctcStop = false;
  var stopped = function () { return !!window.__ctcStop; };
  var say = function (t) { window.__ctcProgress = t; };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var vid = (location.pathname.match(/\/(?:video|photo)\/(\d+)/) || [])[1] || "";
  if (!vid) return { error: "Not a TikTok video page" };
  var val = function (x) { return x === undefined || x === null ? "" : x; };
  var txt = function (e) { return e ? (e.innerText || e.textContent || "").trim() : ""; };
  var cnt = function (s) {
    var m = String(s || "").replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
    if (!m) return "";
    return Math.round(parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || "").toUpperCase()] || 1));
  };

  var byId = {}, order = [];
  var put = function (c, forcedParent) {
    if (!c || !c.cid || byId[c.cid]) return;
    var u = c.user || {};
    var parent = forcedParent || (c.reply_id && c.reply_id !== "0" ? String(c.reply_id) : "");
    byId[c.cid] = {
      id: String(c.cid), parentId: parent, author: u.unique_id || u.uniqueId || "", name: u.nickname || "",
      text: c.text || "", likes: val(c.digg_count), replyCount: parent ? "" : val(c.reply_comment_total),
      time: c.create_time ? new Date(c.create_time * 1000).toISOString() : ""
    };
    order.push(String(c.cid));
    if (Array.isArray(c.reply_comment)) c.reply_comment.forEach(function (r) { put(r, String(c.cid)); });
  };
  var take = function (url, j) {
    if (!j || !Array.isArray(j.comments)) return;
    var m = String(url).match(/[?&]comment_id=(\d+)/);
    j.comments.forEach(function (c) { put(c, /\/comment\/list\/reply/.test(url) && m ? m[1] : ""); });
  };

  /* Feed data the page loaded. If the capture script didn't run (the address lost its #ctc tag), listen from now on. */
  var unhook = function () {};
  if (!window.__ctcCap) {
    var cap0 = window.__ctcCap = [];
    var isFeed = function (u) { return /\/api\/comment\/list\//.test(String(u)); };
    var of = window.fetch, oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
    window.__ctcFetch = of;
    window.fetch = function () {
      var a = arguments, u = a[0] && a[0].url ? a[0].url : String(a[0]);
      return of.apply(this, a).then(function (res) {
        if (isFeed(u)) { try { res.clone().json().then(function (j) { cap0.push({ url: u, json: j }); }, function () {}); } catch (e) {} }
        return res;
      });
    };
    XMLHttpRequest.prototype.open = function (m, u) { this.__ctcUrl = u; return oo.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      var x = this;
      if (isFeed(x.__ctcUrl)) x.addEventListener("load", function () { try { cap0.push({ url: String(x.__ctcUrl), json: JSON.parse(x.responseText) }); } catch (e) {} });
      return os.apply(this, arguments);
    };
    unhook = function () { window.fetch = of; XMLHttpRequest.prototype.open = oo; XMLHttpRequest.prototype.send = os; window.__ctcCap = null; };
  }
  var drained = 0;
  var drain = function () { var cap = window.__ctcCap || []; while (drained < cap.length) { var x = cap[drained++]; take(x.url, x.json); } };
  var tops = function () { drain(); return order.filter(function (k) { return !byId[k].parentId; }); };
  var repliesOf = function (id) { return order.filter(function (k) { return byId[k].parentId === id; }).length; };
  var baseFetch = window.__ctcFetch || window.fetch;

  var videoInfo = function () {
    var v = { id: vid, url: location.origin + location.pathname, author: "", authorName: "", caption: "", likes: "", commentCount: "", shares: "", saves: "", views: "", publishedAt: "", cover: "" };
    try {
      var s = document.getElementById("__UNIVERSAL_DATA_FOR_REHYDRATION__");
      var j = s ? JSON.parse(s.textContent) : null;
      var d = j && j.__DEFAULT_SCOPE__ && j.__DEFAULT_SCOPE__["webapp.video-detail"];
      var it = d && d.itemInfo && d.itemInfo.itemStruct;
      if (it && String(it.id) === vid) {
        var st = it.stats || {}, au = it.author || {};
        v.author = au.uniqueId || ""; v.authorName = au.nickname || ""; v.caption = it.desc || "";
        v.likes = val(st.diggCount); v.commentCount = val(st.commentCount); v.shares = val(st.shareCount); v.saves = val(st.collectCount); v.views = val(st.playCount);
        v.publishedAt = it.createTime ? new Date(it.createTime * 1000).toISOString() : "";
        v.cover = (it.video && (it.video.cover || it.video.originCover)) || "";
      }
    } catch (e) {}
    var q = function (s) { return document.querySelector(s); };
    if (!v.author) v.author = decodeURIComponent((location.pathname.match(/\/@([^\/]+)/) || [])[1] || "");
    if (!v.caption) v.caption = txt(q('[data-e2e="browse-video-desc"], [data-e2e="video-desc"]'));
    if (v.likes === "") v.likes = cnt(txt(q('[data-e2e="browse-like-count"], [data-e2e="like-count"]')));
    if (v.commentCount === "") v.commentCount = cnt(txt(q('[data-e2e="browse-comment-count"], [data-e2e="comment-count"]')));
    if (v.shares === "") v.shares = cnt(txt(q('[data-e2e="share-count"]')));
    v.aliases = [vid, (location.hash.match(/ctc=(\d+)/) || [])[1]].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    return v;
  };

  var api = async function (path, params) {
    var qs = Object.keys(params).map(function (k) { return k + "=" + encodeURIComponent(params[k]); }).join("&");
    var url = location.origin + path + "?aid=1988&" + qs;
    try {
      var res = await baseFetch.call(window, url, { credentials: "include" });
      var t = await res.text();
      if (!res.ok || !t) return null;
      var j = JSON.parse(t);
      if (j && j.comments === null) j.comments = [];
      return j && Array.isArray(j.comments) ? { url: url, j: j } : null;
    } catch (e) { return null; }
  };
  var viaFeed = async function (total) {
    var res = await api("/api/comment/list/", { aweme_id: vid, count: 50, cursor: 0 });
    if (!res || (!res.j.comments.length && total)) return false;
    while (res) {
      take(res.url, res.j);
      say("Comments: " + tops().length + (max ? " of " + max : total ? " of ~" + total : ""));
      if (stopped() || (max && tops().length >= max) || !res.j.has_more) break;
      await sleep(350 + Math.random() * 400);
      res = await api("/api/comment/list/", { aweme_id: vid, count: 50, cursor: res.j.cursor });
    }
    if (replies) {
      var wanted = tops().slice(0, max || undefined).filter(function (k) { return Number(byId[k].replyCount) > repliesOf(k); });
      for (var i = 0; i < wanted.length && !stopped(); i++) {
        var cursor = 0, more = true;
        while (more && !stopped()) {
          say("Replies: comment " + (i + 1) + " of " + wanted.length);
          var r = await api("/api/comment/list/reply/", { item_id: vid, comment_id: wanted[i], count: 50, cursor: cursor });
          if (!r) break;
          take(r.url, r.j);
          more = !!r.j.has_more; cursor = r.j.cursor;
          await sleep(250 + Math.random() * 300);
        }
      }
    }
    return true;
  };

  var L1 = '[data-e2e="comment-level-1"]', L2 = '[data-e2e="comment-level-2"]';
  var onScreen = function () { return document.querySelectorAll(L1).length; };
  var visible = function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  var waitFor = async function (test, ms) { for (var t = 0; t < ms && !stopped(); t += 300) { if (test()) return true; await sleep(300); } return test(); };
  var scroller = function () {
    var e = document.querySelector(L1);
    while (e && e !== document.body) {
      var oy = getComputedStyle(e).overflowY;
      if (e.scrollHeight > e.clientHeight + 20 && (oy === "auto" || oy === "scroll")) return e;
      e = e.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  };
  var fromScreen = function () {
    var seen = {};
    order.forEach(function (k) { seen[(byId[k].author || byId[k].name) + "|" + byId[k].text] = 1; seen[byId[k].name + "|" + byId[k].text] = 1; });
    var lastTop = "", screenTops = [];
    document.querySelectorAll(L1 + ", " + L2).forEach(function (t) {
      var lvl = t.getAttribute("data-e2e").slice(-1), box2 = t;
      while (box2.parentElement && !box2.querySelector('[data-e2e="comment-username-' + lvl + '"]')) box2 = box2.parentElement;
      var user = box2.querySelector('[data-e2e="comment-username-' + lvl + '"]');
      var link = user && (user.closest("a") || user.querySelector("a"));
      var handle = link ? decodeURIComponent(((link.getAttribute("href") || "").match(/\/@([^\/?]+)/) || [])[1] || "") : "";
      var name = txt(user), text = txt(t);
      var likeEl = box2.querySelector('[data-e2e="comment-like-count"]');
      var key = (handle || name) + "|" + text;
      var id = "s" + Array.prototype.reduce.call(key, function (h, ch) { return (h * 31 + ch.charCodeAt(0)) >>> 0; }, 7).toString(36);
      if (lvl === "1") lastTop = seen[key] ? (order.filter(function (k) { return (byId[k].author || byId[k].name) + "|" + byId[k].text === key || byId[k].name + "|" + byId[k].text === key; })[0] || id) : id;
      if (seen[key] || byId[id]) return;
      seen[key] = 1;
      byId[id] = { id: id, parentId: lvl === "2" ? lastTop : "", author: handle, name: name, text: text, likes: likeEl ? cnt(txt(likeEl)) : "", replyCount: "", time: "", fromScreen: true };
      order.push(id);
      if (lvl === "1") {
        var item = box2.closest('[class*="CommentItem"], [class*="CommentObject"]') || box2.parentElement;
        screenTops.push({ id: id, texts: Array.prototype.map.call(item.querySelectorAll(L2), function (r) { return txt(r); }) });
      }
    });
    order.forEach(function (k) {
      var c = byId[k];
      if (!c.parentId || byId[c.parentId]) return;
      var home = screenTops.filter(function (s2) { return s2.texts.indexOf(c.text) !== -1; })[0];
      if (home) c.parentId = home.id;
    });
  };
  var viaScroll = async function () {
    if (!onScreen()) {
      var btn = document.querySelector('[data-e2e="comment-icon"], [data-e2e="browse-comment-icon"]');
      if (btn) (btn.closest("button") || btn).click();
      await waitFor(function () { return onScreen() > 0; }, 8000);
    }
    var idle = 0;
    while (!stopped() && idle < 4) {
      var have = Math.max(tops().length, onScreen());
      say("Scrolling comments: " + have + (max ? " of " + max : ""));
      if (max && have >= max) break;
      var sc = scroller();
      sc.scrollTop = sc.scrollHeight;
      if (sc === document.scrollingElement) window.scrollTo(0, document.body.scrollHeight);
      var grew = await waitFor(function () { return Math.max(tops().length, onScreen()) > have; }, 5000);
      idle = grew ? 0 : idle + 1;
    }
    if (replies) {
      for (var clicks = 0; clicks < 3000 && !stopped(); clicks++) {
        var btns = Array.prototype.filter.call(document.querySelectorAll('[data-e2e^="view-more"]'), function (x) {
          return !x.hasAttribute("data-ctc-done") && visible(x) && !/hide/i.test(txt(x));
        });
        if (!btns.length) break;
        var x = btns[0], before = order.length + document.querySelectorAll(L2).length;
        x.scrollIntoView({ block: "center" });
        x.click();
        say("Opening replies: " + document.querySelectorAll(L2).length + " so far");
        var got = await waitFor(function () { drain(); return order.length + document.querySelectorAll(L2).length > before; }, 4000);
        if (!got || !x.isConnected) x.setAttribute("data-ctc-done", "1");
        await sleep(250 + Math.random() * 300);
      }
    }
    drain();
    fromScreen();
  };

  var v = videoInfo();
  say("Reading the comment feed");
  var ok = await viaFeed(Number(v.commentCount) || 0);
  if (!ok && !stopped()) { say("TikTok blocked the direct feed, so scrolling the comments instead"); await viaScroll(); }
  drain();
  unhook();
  var keep = tops().slice(0, max || undefined), keepSet = {}, list = [];
  keep.forEach(function (k) { keepSet[k] = 1; });
  keep.forEach(function (k) {
    list.push(byId[k]);
    order.filter(function (r) { return byId[r].parentId === k; })
      .sort(function (a, c) { return (byId[a].time || "").localeCompare(byId[c].time || ""); })
      .forEach(function (r) { list.push(byId[r]); });
  });
  order.forEach(function (r) { var c = byId[r]; if (c.parentId && !keepSet[c.parentId] && byId[c.parentId] === undefined) list.push(c); });
  return {
    video: v, comments: list, method: ok ? "feed" : "scroll",
    screen: list.filter(function (c) { return c.fromScreen; }).length
  };
}

// Runs on an Ulta product page, in the page's own world. Ulta's reviews come from PowerReviews: the page's review
// widget asks display.powerreviews.com for them with Ulta's own merchant id and key. This watches for that request
// (scrolling down to the reviews so the widget loads), then pages through the same address 25 reviews at a time,
// newest first. If no such request shows up, it looks for the review service's address in the page's own scripts.
async function ultaRun(max) {
  window.__ctcStop = false;
  var stopped = function () { return !!window.__ctcStop; };
  var say = function (t) { window.__ctcProgress = t; };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var val = function (x) { return x === undefined || x === null ? "" : x; };
  var txt = function (e) { return e ? (e.innerText || e.textContent || "").trim() : ""; };
  var hashId = (location.hash.match(/ctc=([a-z]*prod\d+)/i) || [])[1] || "";
  var pathId = (location.pathname.match(/((?:pim|xlsimp)prod\d+)/i) || [])[1] || (location.search.match(/productid=((?:pim|xlsimp)prod\d+)/i) || [])[1] || "";
  if (document.querySelector('iframe[src*="captcha"], #px-captcha, [id*="challenge-form"]')) return { captcha: true };

  /* The product, from the page's structured data (falling back to what's on screen). */
  var product = function () {
    var p = { id: pathId || hashId, title: "", brand: "", rating: "", reviewCount: "", image: "", url: location.origin + location.pathname };
    document.querySelectorAll('script[type="application/ld+json"]').forEach(function (s) {
      var j;
      try { j = JSON.parse(s.textContent); } catch (e) { return; }
      (Array.isArray(j) ? j : j && j["@graph"] ? j["@graph"] : [j]).forEach(function (x) {
        if (!x || !/product/i.test([].concat(x["@type"] || "").join(" "))) return;
        var b = x.brand, ar = x.aggregateRating || {}, img = [].concat(x.image || "")[0];
        p.title = p.title || x.name || "";
        p.brand = p.brand || (b && (b.name || (typeof b === "string" ? b : ""))) || "";
        if (p.rating === "" && ar.ratingValue != null) p.rating = Number(ar.ratingValue);
        if (p.reviewCount === "" && (ar.reviewCount != null || ar.ratingCount != null)) p.reviewCount = Number(ar.reviewCount != null ? ar.reviewCount : ar.ratingCount);
        p.image = p.image || (img && (img.url || img)) || "";
      });
    });
    var og = function (k) { var m = document.querySelector('meta[property="og:' + k + '"]'); return m ? m.getAttribute("content") || "" : ""; };
    if (!p.title) p.title = txt(document.querySelector("h1")).split("\n").pop() || og("title").replace(/\s*\|\s*Ulta Beauty\s*$/i, "");
    if (!p.image) p.image = og("image");
    var canon = (document.querySelector('link[rel="canonical"]') || {}).href || "";
    if (/\/p\//.test(canon)) p.url = canon.split("?")[0];
    p.aliases = [hashId, pathId].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    return p;
  };

  /* The review service's address, as the page's widget asked for it. */
  var REVIEWS = /^https:\/\/[^\/]*powerreviews\.com\/m\/\d+\/l\/[\w-]+\/product\/[^\/?#]+\/reviews\?/i;
  var found = "";
  var look = function (list) {
    for (var i = 0; i < list.length && !found; i++) if (REVIEWS.test(list[i].name) && /[?&]apikey=/i.test(list[i].name)) found = list[i].name;
  };
  var obs = null;
  try {
    obs = new PerformanceObserver(function (l) { look(l.getEntries()); });
    obs.observe({ type: "resource", buffered: true });
  } catch (e) {}
  look(performance.getEntriesByType("resource"));
  var fromScripts = function () {
    var html = document.documentElement.innerHTML;
    var m = html.match(/https:\/\/[\w.]*powerreviews\.com\/m\/\d+\/l\/[\w-]+\/product\/[^\/"'?\\]+\/reviews\?[^"'\s\\<]*apikey=[\w-]+[^"'\s\\<]*/i);
    if (m) return m[0].replace(/&amp;/g, "&");
    var key = html.match(/["']?api_?key["']?\s*[:=]\s*["']([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})["']/i);
    var merchant = html.match(/["']?merchant_?id["']?\s*[:=]\s*["']?(\d{3,})/i);
    var locale = html.match(/["']?locale["']?\s*[:=]\s*["']([a-z]{2}_[A-Z]{2})["']/);
    var id = pathId || hashId;
    if (!key || !merchant || !id) return "";
    return "https://display.powerreviews.com/m/" + merchant[1] + "/l/" + (locale ? locale[1] : "en_US") + "/product/" + id + "/reviews?apikey=" + key[1];
  };
  /* The widget loads when the reviews come into view: scroll down in steps until it asks. */
  say("Opening the reviews");
  for (var w = 0; w < 24 && !found && !stopped(); w++) {
    var anchor = document.querySelector('#reviews, [id*="review" i], [class*="Review" i], [data-test*="review" i]');
    if (anchor && w % 2 === 0) anchor.scrollIntoView({ block: "center" });
    else window.scrollTo(0, Math.min(document.body.scrollHeight, (w + 1) * window.innerHeight * 0.8));
    await sleep(700);
    look(performance.getEntriesByType("resource"));
  }
  if (obs) obs.disconnect();
  if (!found) found = fromScripts();
  var info = product();
  if (!found) return { error: "Couldn't find the reviews on this page. Open it in the worker window to check it shows reviews, then retry." };

  var base = new URL(found);
  var pageId = decodeURIComponent((base.pathname.match(/\/product\/([^\/]+)\/reviews/) || [])[1] || "");
  if (pageId && !info.id) info.id = pageId;
  if (pageId && info.aliases.indexOf(pageId) === -1) info.aliases.push(pageId);
  ["paging.from", "paging.size", "sort", "filters", "search", "page_locale"].forEach(function (k) { base.searchParams.delete(k); });
  var SIZE = 25;
  var get = async function (from) {
    var u = new URL(base.href);
    u.searchParams.set("paging.from", String(from));
    u.searchParams.set("paging.size", String(SIZE));
    u.searchParams.set("sort", "Newest");
    for (var tries = 0; tries < 3; tries++) {
      try {
        var res = await fetch(u.href, { credentials: "omit" });
        if (res.status === 429) { await sleep(5000 * (tries + 1)); continue; }
        if (!res.ok) return { error: "HTTP " + res.status };
        return await res.json();
      } catch (e) { await sleep(1500); }
    }
    return { error: "the review service didn't answer" };
  };
  var when = function (ms) { var n = Number(ms); return n ? new Date(n < 1e12 ? n * 1000 : n).toISOString() : (typeof ms === "string" ? ms : ""); };
  var fromData = function (r) {
    var d = r.details || {}, m = r.metrics || {}, b = r.badges || {};
    var props = (d.properties || []).map(function (x) {
      var v = [].concat(x.value || []).join(", ");
      return v ? (x.label || x.key) + ": " + v : "";
    }).filter(Boolean);
    var resp = (r.responses || []).filter(function (x) { return x && (x.response || x.text); })[0];
    var media = (r.media || []).map(function (x) { return x.uri || x.url || ""; }).filter(Boolean);
    var bottom = String(d.bottom_line || "");
    return {
      id: String(r.review_id || r.ugc_id || r.internal_review_id || ""), author: d.nickname || "", location: d.location || "",
      rating: val(m.rating), title: d.headline || "", text: d.comments || "",
      helpful: val(m.helpful_votes), notHelpful: val(m.not_helpful_votes),
      published: when(d.created_date), verified: !!(b.is_verified_buyer || b.is_verified_reviewer),
      recommends: /^yes$/i.test(bottom) ? "yes" : /^no$/i.test(bottom) ? "no" : "",
      details: props.join(" | "), images: media,
      syndicated: (r.syndication && (r.syndication.name || r.syndication.source)) || "",
      reply: resp ? { text: resp.response || resp.text, time: when(resp.created_date || resp.date), author: resp.responder || resp.name || "" } : null,
      link: info.url
    };
  };

  var all = [], seen = {}, total = "", from = 0, note = "";
  while (!stopped()) {
    say("Reviews: " + all.length + (max ? " of " + max : total !== "" ? " of ~" + total : ""));
    var j = await get(from);
    if (!j || j.error) { note = j && j.error ? "stopped early: " + j.error : "stopped early"; break; }
    var res = (j.results || [])[0] || {}, pg = j.paging || {}, roll = res.rollup || {};
    if (total === "" && pg.total_results != null) total = Number(pg.total_results);
    if (roll.average_rating != null && info.rating === "") info.rating = Number(roll.average_rating);
    if (roll.review_count != null) info.reviewCount = Number(roll.review_count);
    if (roll.recommended_ratio != null) info.recommended = Math.round(Number(roll.recommended_ratio) * 100) + "%";
    if (!info.title && roll.name) info.title = roll.name;
    var fresh = (res.reviews || []).map(fromData).filter(function (x) { if (!x.id || seen[x.id]) return false; seen[x.id] = 1; return true; });
    all = all.concat(fresh);
    from += SIZE;
    if (!fresh.length || (max && all.length >= max) || (total !== "" && from >= total)) break;
    await sleep(400 + Math.random() * 500);
  }
  if (info.reviewCount === "" && total !== "") info.reviewCount = total;
  if (max) all = all.slice(0, max);
  return { product: info, reviews: all, note: note };
}

if (typeof module !== "undefined") module.exports = { redditFetch, amazonProbe, amazonStar, trustpilotRun, tiktokRun, ultaRun };

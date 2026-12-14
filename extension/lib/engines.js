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
  var a = (location.pathname.match(/\/(?:product-reviews|portal\/customer-reviews|dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?![A-Z0-9])/i) || [])[1] ||
    ((document.querySelector('link[rel="canonical"]') || {}).href || "").match(/\/(?:dp|product-reviews|portal\/customer-reviews)\/([A-Z0-9]{10})(?![A-Z0-9])/i)?.[1] ||
    (document.querySelector("#ASIN") || {}).value || "";
  return { asin: a.toUpperCase(), host: location.hostname.replace(/^www\./, ""), signin: /\/ap\/signin/.test(location.pathname) };
}

// Runs on one Amazon star list (the tab is already on /product-reviews/<ASIN>/?filterByStar=...). Two layouts:
// - the new reviews page (/portal/customer-reviews/<ASIN>, Dec 2026): its reviews and the address of the next page
//   are in a JSON block (#arp-bootstrap); it follows those pages. If that stops working, it clicks "Load more
//   reviews" and reads the page instead.
// - the old page (data-hook="review"): checks the star filter really applied (falling back to the page's own
//   dropdown), then clicks "Show more reviews".
// Either way it stops at quota reviews of that star or when there are no more.
async function amazonStar(want, label, quota, value) {
  window.__ctcStop = false;
  var stopped = function () { return !!window.__ctcStop; };
  var say = function (t) { window.__ctcProgress = t; };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var REVIEW = '[data-hook="review"], article.arp-review, article[data-review-id]';
  var RATING = '[data-hook="review-star-rating"], [data-hook="cmps-review-star-rating"], i[class*="a-star"], .arp-stars [role="img"]';
  var NEW = '#arp-bootstrap, article.arp-review, [data-testid="arp-load-more"]';
  if (/\/ap\/signin/.test(location.pathname)) return { signin: true };
  if (document.querySelector('form[action*="validateCaptcha"], #captchacharacters')) return { captcha: true };
  for (var w = 0; w < 12000 && !stopped() && !document.querySelector(REVIEW) && !document.querySelector(NEW); w += 300) await sleep(300);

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
    var m = ((e.textContent || "").trim() || e.getAttribute("aria-label") || "").match(/(\d+(?:[.,]\d)?)/);
    if (m) return Number(m[1].replace(",", "."));
    m = String(e.className || "").match(/a-star-(?:mini-)?(\d)(?:-(\d))?/);
    return m ? Number(m[1] + (m[2] ? "." + m[2] : "")) : "";
  };
  var helpful = function (s) { if (!s) return ""; if (/^(one|a|an|1)\s/i.test(s)) return 1; return num(s); };
  var findMore = function (d) {
    var hooked = d.querySelector('[data-hook="show-more-button"], [data-testid="arp-load-more-reviews"]:not([disabled]):not([aria-disabled="true"])');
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
  var boot = null;
  try { var bs = document.getElementById("arp-bootstrap"); if (bs) boot = JSON.parse(bs.textContent); } catch (e) {}
  var bootGet = function (path) { var o = boot; for (var i = 0; o != null && i < path.length; i++) o = o[path[i]]; return o == null ? "" : o; };
  var fullImage = function (u) { return String(u || "").replace(/\._[A-Za-z0-9,_-]+_?\.(jpe?g|png|gif|webp|avif)$/i, ".$1"); };
  var product = function () {
    var q = function (s) { return document.querySelector(s); };
    if (boot && bootGet(["context", "asin"])) {
      var ba = String(bootGet(["context", "asin"])).toUpperCase(), ali = [];
      [(location.hash.match(/ctc=([A-Z0-9]{10})/i) || [])[1], ba].forEach(function (x) { if (x && ali.indexOf(x.toUpperCase()) === -1) ali.push(x.toUpperCase()); });
      return {
        asin: ba, aliases: ali, host: location.hostname.replace(/^www\./, ""),
        title: bootGet(["product", "productTitle"]) || txt(q(".arp-product-title")) || document.title.replace(/^Amazon\.[^:]*:\s*/i, "").replace(/^Customer reviews:\s*/i, ""),
        rating: bootGet(["ratings", "rating"]), ratingCount: bootGet(["ratings", "ratingCount"]),
        image: fullImage(bootGet(["product", "imageUrl"]))
      };
    }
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
      var id = (r.getAttribute("data-review-id") || r.id || "").replace(/^(customer_review(_foreign)?|arp-review)-/, "");
      var title = clean(r.querySelector('[data-hook="review-title"], .arp-review-title-content'), "i, .a-icon-alt, .a-letter-space").replace(/^\d+(?:[.,]\d)? out of 5 stars\s*/i, "");
      var date = txt(r.querySelector('[data-hook="review-date"], .arp-review-date'));
      var author = txt(r.querySelector(".a-profile-name"));
      if (!id) id = [author, title, date].join("|");
      if (seen[id]) return;
      seen[id] = 1;
      var text = txt(r.querySelector('[data-hook="review-body"], .arp-review-body')).replace(/\s*(Read more|Read less|See more|See less)\s*$/i, "");
      var imgs = [];
      r.querySelectorAll('img[data-hook="review-image-tile"], [data-hook="review-image-tile"] img, img.review-image-tile, .review-image-tile-section img, .arp-review-lockup img[src*="/images/I/"]').forEach(function (i) {
        if (i.closest(".arp-review-author")) return;
        var u = i.getAttribute("data-src") || i.src;
        if (u) imgs.push(fullImage(u));
      });
      var link = r.querySelector('a[data-hook="review-title"], .arp-review-title-content a');
      var variants = [];
      r.querySelectorAll('[data-hook="format-strip"], [data-hook="format-strip-linkless"], .arp-review-variation').forEach(function (v) {
        clean(v, "i", "\n").split(/\s*\n\s*/).forEach(function (x) { if (x) variants.push(x); });
      });
      out.push({
        id: id, author: author,
        rating: stars(r.querySelector(RATING)),
        title: title, date: date,
        verified: !!r.querySelector('[data-hook="avp-badge"], [data-hook="avp-badge-linkless"], .arp-verified'),
        variant: variants.join(" | "),
        text: text,
        helpful: helpful(txt(r.querySelector('[data-hook="helpful-vote-statement"], .arp-review-helpful'))),
        images: imgs.filter(function (u, n) { return imgs.indexOf(u) === n; }),
        link: link && link.getAttribute("href") ? new URL(link.getAttribute("href"), location.href).href.replace(/\/ref=[^/?#]*/, "").replace(/\?ie=UTF8$/, "") : (/^R[A-Z0-9]+$/.test(id) ? location.origin + "/gp/customer-reviews/" + id : "")
      });
    });
    return out;
  };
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

  // New layout: page through the JSON the page itself uses. Returns null (and the caller reads the page instead) if
  // the filter didn't apply or the next pages don't come back in a shape it knows.
  var fromJson = function (r) {
    var imgs = [];
    (r.images || []).forEach(function (m) {
      var u = typeof m === "string" ? m : "";
      if (!u && m) ["hiResUrl", "largeUrl", "fullUrl", "originalUrl", "url", "src", "imageUrl", "mediumUrl", "thumbnailUrl"].some(function (k) { return (u = typeof m[k] === "string" ? m[k] : ""); });
      if (!u && m) for (var k in m) if (typeof m[k] === "string" && /^https?:\/\//.test(m[k])) { u = m[k]; break; }
      if (u) { u = fullImage(u); if (imgs.indexOf(u) === -1) imgs.push(u); }
    });
    var id = String(r.id || r.reviewId || "");
    return {
      id: id, author: r.authorDisplayName || r.author || "",
      rating: r.rating === "" || r.rating == null || isNaN(Number(r.rating)) ? "" : Number(r.rating),
      title: String(r.title || "").trim(), date: String(r.dateText || r.date || "").trim(),
      verified: !!r.verifiedPurchase,
      variant: String(r.variationText || "").split(/\s*\n\s*|\s*\|\s*/).filter(Boolean).join(" | "),
      text: String(r.body || "").replace(/\s+$/, "").trim(),
      helpful: Number(r.helpfulCount) > 0 ? Number(r.helpfulCount) : "",
      images: imgs,
      link: r.reviewUrl ? new URL(r.reviewUrl, location.href).href.replace(/\/ref=[^/?#]*/, "").replace(/\?ie=UTF8$/, "") : (/^R[A-Z0-9]+$/.test(id) ? location.origin + "/gp/customer-reviews/" + id : "")
    };
  };
  var dig = function (o, key, depth) {
    if (!o || typeof o !== "object" || (depth || 0) > 6) return undefined;
    if (Object.prototype.hasOwnProperty.call(o, key)) return o[key];
    for (var k in o) { var v = dig(o[k], key, (depth || 0) + 1); if (v !== undefined) return v; }
    return undefined;
  };
  var reviewsIn = function (o) {
    var list = dig(o, "reviewList");
    list = list && Array.isArray(list.reviews) ? list.reviews : dig(o, "reviews");
    return Array.isArray(list) && list.every(function (r) { return r && typeof r === "object" && (r.id || r.reviewId); }) ? list : null;
  };
  var parseReply = function (text) {
    try { return JSON.parse(text); } catch (e) {}
    try {
      var doc = new DOMParser().parseFromString(text, "text/html"), sc = doc.getElementById("arp-bootstrap") || doc.querySelector('script[type="application/json"]');
      if (sc) return JSON.parse(sc.textContent);
    } catch (e) {}
    return null;
  };
  var csrf = "";
  try { csrf = decodeURIComponent((JSON.parse(document.getElementById("arp-host-bootstrap").textContent) || {}).csrfToken || ""); } catch (e) {}
  var arpJson = async function (q, lab, wanted) {
    var applied = bootGet(["filters", "filterByStar"]);
    if (!boot || !reviewsIn(boot) || (wanted && applied && applied !== value)) return null;
    var got = {}, order = [], add = function (list) {
      var n = 0;
      list.forEach(function (r) { var x = fromJson(r); if (x.id && !got[x.id]) { got[x.id] = x; order.push(x.id); n++; } });
      return n;
    };
    var match = function () { return order.filter(function (id) { return !wanted || Math.round(got[id].rating || 0) === wanted; }); };
    add(reviewsIn(boot));
    var next = bootGet(["pagination", "nextAjaxUrl"]), pages = 0, broke = false;
    while (next && !stopped() && pages < 60) {
      say(lab + ": " + match().length + (q ? " of " + q : "") + " found");
      if (q && match().length >= q) break;
      await sleep(700 + Math.random() * 900);
      var res = null, data = null;
      for (var tries = 0; tries < 2 && !data && !stopped(); tries++) {
        try {
          var h = { Accept: "application/json, text/html;q=0.9, */*;q=0.8", "X-Requested-With": "XMLHttpRequest" };
          if (csrf) h["anti-csrftoken-a2z"] = csrf;
          res = await fetch(new URL(next, location.href).href, { credentials: "include", headers: h });
          if (res.ok) data = parseReply(await res.text());
        } catch (e) {}
        if (!data && tries === 0) await sleep(2000);
      }
      var list = data && reviewsIn(data);
      if (!list) { broke = true; break; }
      pages++;
      var added = add(list), n2 = dig(data, "nextAjaxUrl");
      if (!added || !n2 || n2 === next) break;
      next = n2;
    }
    var out = match().map(function (id) { return got[id]; });
    return { reviews: q ? out.slice(0, q) : out, broke: broke, done: !broke };
  };

  var note = "";
  var isNew = !!document.querySelector(NEW);
  if (isNew) {
    var j = await arpJson(quota, label, want);
    if (j && j.done) return { product: product(), reviews: j.reviews, note: "" };
    // Fall back to clicking "Load more reviews" on the page; keep whatever the JSON already gave.
    if (want && document.querySelector(REVIEW) && !filtered(document, want)) {
      say(label + ": applying the star filter on the page");
      if (!(await filterByDropdown(document, value)) || !filtered(document, want)) note = "filter ignored, kept matches only";
    }
    var fromPage = await harvest(document, quota, label, want), seenIds = {}, merged = [];
    (j ? j.reviews : []).concat(fromPage).forEach(function (r) { if (!seenIds[r.id]) { seenIds[r.id] = 1; merged.push(r); } });
    return { product: product(), reviews: quota ? merged.slice(0, quota) : merged, note: note };
  }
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

if (typeof module !== "undefined") module.exports = { redditFetch, amazonProbe, amazonStar, trustpilotRun, tiktokRun };

// Stand-ins for the five sites (plus Amazon's media servers and the Notion API, for Amazon Assets), served over local HTTPS. Chrome is pointed at them with --host-resolver-rules, so the
// extension talks to "www.amazon.com.au" etc. exactly as it would for real. They copy the structure the engines rely
// on (data-hook attributes, __NEXT_DATA__, TikTok's feed endpoints, Reddit's .json and morechildren, the YouTube API),
// including the awkward cases: ignored star filters, a sign-in wall, a blocked TikTok feed, cards-only Trustpilot pages.

const state = { amazonLoggedIn: false, hits: {}, notion: [] };
const hit = k => { state.hits[k] = (state.hits[k] || 0) + 1; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const html = body => `<!doctype html><html><head><meta charset="utf-8"></head><body>${body}</body></html>`;

// ---------- Amazon ----------

const AMZ = {
  B0TEST0001: { title: "Hydrating Face Cream 50ml", counts: { 5: 150, 4: 25, 3: 12, 2: 0, 1: 30 } },
  B0TEST0002: { title: "Night Serum (star filter in the address is ignored)", counts: { 5: 8, 4: 8, 3: 8, 2: 8, 1: 8 }, ignoresUrlFilter: true },
  B0TEST0003: { title: "Lip Balm (from a short link)", counts: { 5: 5, 4: 5, 3: 5, 2: 5, 1: 5 } },
  B0SIGNIN01: { title: "Sunscreen (needs sign-in)", counts: { 5: 3, 4: 3, 3: 3, 2: 3, 1: 3 }, signin: true },
  // Amazon Assets: every other review has two photos; every fourth has a video (an .mp4 for 3 stars and up, a
  // streamed .m3u8 below). 11 reviews with media, 22 photos, 6 videos (2 streamed).
  B0MEDIA001: { title: "Glow Serum 30ml", counts: { 5: 12, 4: 4, 3: 0, 2: 2, 1: 3 }, media: true },
};
const hasMedia = (asin, i) => !!AMZ[asin].media && i % 2 === 0;
function amzMedia(asin, star, i, id) {
  if (!hasMedia(asin, i)) return "";
  const imgs = [1, 2].map(n => `<img data-hook="review-image-tile" src="https://m.media-amazon.com/images/I/IMG${id}-${n}._SY88_.jpg">`).join("");
  const vid = i % 4 !== 0 ? "" : star >= 3
    ? `<div class="video-block"><input type="hidden" class="video-url" value="https://m.media-amazon.com/images/S/vse/${id}.mp4"></div>`
    : `<div data-video-url="https://m.media-amazon.com/images/S/vse/${id}/master.m3u8"></div>`;
  return `<div class="review-image-tile-section">${imgs}</div>${vid}`;
}
const STAR = { five_star: 5, four_star: 4, three_star: 3, two_star: 2, one_star: 1 };

function amzReview(asin, star, i) {
  const id = `R${asin.slice(-2)}${star}X${String(i).padStart(3, "0")}`;
  return `<div data-hook="review" id="${id}">
    <span class="a-profile-name">Buyer ${star}-${i}</span>
    <a data-hook="review-title" href="/gp/customer-reviews/${id}"><i data-hook="review-star-rating" class="a-icon a-star-${star}"><span class="a-icon-alt">${star}.0 out of 5 stars</span></i><span class="a-letter-space"></span><span>Title ${star}-${i}</span></a>
    <span data-hook="review-date">Reviewed in Australia on 3 March 2025</span>
    <a data-hook="format-strip">Size: 50ml<i class="a-icon-text-separator"></i>Colour: White</a>
    <span data-hook="avp-badge">Verified Purchase</span>
    <span data-hook="review-body"><span>Star ${star} review ${i}. It ${star > 3 ? "soaks in fast and keeps my skin soft all day" : "broke me out and the smell is too strong"}.<br>Second line.</span></span>
    ${amzMedia(asin, star, i, id)}
    <span data-hook="helpful-vote-statement">${i % 3 === 0 ? "One person found this helpful" : (i % 3) + " people found this helpful"}</span>
  </div>`;
}
// opts: media (only reviews with photos or videos), recent (newest first: the list reversed).
const amzAll = (asin, star, opts = {}) => {
  const p = AMZ[asin], out = [];
  const stars = star ? [star] : [5, 4, 3, 2, 1];
  for (const s of stars) for (let i = 0; i < p.counts[s]; i++) if (!opts.media || hasMedia(asin, i)) out.push([s, i]);
  return opts.recent ? out.reverse() : out;
};
const amzList = (asin, star, from, n, opts) => amzAll(asin, star, opts).slice(from, from + n).map(([s, i]) => amzReview(asin, s, i)).join("");
const amzTotal = (asin, star, opts) => amzAll(asin, star, opts).length;

function amazonPage(asin, star, opts = {}) {
  const p = AMZ[asin], shown = Math.min(10, amzTotal(asin, star, opts)), q = `&media=${opts.media ? 1 : ""}&recent=${opts.recent ? 1 : ""}`;
  return html(`
    <a data-hook="product-link" href="/dp/${asin}">${esc(p.title)}</a>
    ${p.media ? '<img data-hook="cr-product-image" src="https://m.media-amazon.com/images/I/main-' + asin + '.jpg">' : ""}
    <span data-hook="rating-out-of-text">4.4 out of 5</span>
    <div data-hook="total-review-count">2,345 global ratings</div>
    <select name="filterByStar"><option value="all_stars">All</option>${Object.keys(STAR).map(v => `<option value="${v}">${v}</option>`).join("")}</select>
    <div id="list">${amzList(asin, star, 0, 10, opts)}</div>
    <span data-hook="show-more-button" class="a-button" style="display:${shown < amzTotal(asin, star, opts) ? "inline-block" : "none"}"><span class="a-button-inner"><input class="a-button-input" type="submit"><span class="a-button-text">Show more reviews</span></span></span>
    <script>
      var asin = ${JSON.stringify(asin)}, star = ${star || 0}, shown = ${shown}, total = ${amzTotal(asin, star, opts)}, q = ${JSON.stringify(q)};
      var btn = document.querySelector('[data-hook="show-more-button"]');
      btn.addEventListener("click", function () {
        fetch("/mock/amz-more?asin=" + asin + "&star=" + star + "&from=" + shown + q).then(function (r) { return r.text(); }).then(function (t) {
          setTimeout(function () {
            document.getElementById("list").insertAdjacentHTML("beforeend", t);
            shown = document.querySelectorAll('[data-hook="review"]').length;
            if (shown >= total) btn.style.display = "none";
          }, 150);
        });
      });
      document.querySelector('select[name="filterByStar"]').addEventListener("change", function (e) {
        var s = { five_star: 5, four_star: 4, three_star: 3, two_star: 2, one_star: 1 }[e.target.value] || 0;
        fetch("/mock/amz-more?asin=" + asin + "&star=" + s + "&from=0").then(function (r) { return r.text(); }).then(function (t) {
          star = s; total = ${JSON.stringify(AMZ[asin].counts)}[s] || 0;
          document.getElementById("list").innerHTML = t;
          shown = document.querySelectorAll('[data-hook="review"]').length;
          btn.style.display = shown < total ? "inline-block" : "none";
        });
      });
    </script>`);
}

function amazon(u, res) {
  const m = u.pathname.match(/^\/product-reviews\/([A-Z0-9]{10})/);
  if (m) {
    const asin = m[1], p = AMZ[asin];
    if (!p) return send(res, 404, "text/html", html("Not found"));
    if (p.signin && !state.amazonLoggedIn) return redirect(res, "/ap/signin?openid.return_to=" + encodeURIComponent(u.href));
    hit("amazon:" + asin);
    const star = STAR[u.searchParams.get("filterByStar")] || 0;
    const opts = { media: u.searchParams.get("mediaType") === "media_reviews_only", recent: u.searchParams.get("sortBy") === "recent" };
    if (p.media) hit(`amazon:${asin}:${opts.media ? "media" : "all"}:${opts.recent ? "recent" : "helpful"}`);
    return send(res, 200, "text/html", amazonPage(asin, p.ignoresUrlFilter ? 0 : star, opts));
  }
  if (u.pathname === "/mock/amz-more") {
    const asin = u.searchParams.get("asin"), star = Number(u.searchParams.get("star")), from = Number(u.searchParams.get("from"));
    return send(res, 200, "text/html", amzList(asin, star, from, 10, { media: !!u.searchParams.get("media"), recent: !!u.searchParams.get("recent") }));
  }
  if (u.pathname.startsWith("/ap/signin")) return send(res, 200, "text/html", html("<h1>Sign in</h1>"));
  if (/^\/dp\//.test(u.pathname)) return send(res, 200, "text/html", html(`<span id="productTitle">Product</span><input id="ASIN" value="${u.pathname.split("/")[2]}">`));
  return send(res, 404, "text/html", html("Not found"));
}

// ---------- Reddit ----------

const rc = (id, parent, body, score = 1, replies = "") => ({
  kind: "t1", data: { id, name: "t1_" + id, parent_id: parent, author: "user_" + id, score, created_utc: 1735689600, body, permalink: `/r/test/comments/abc123/x/${id}/`, replies, extra_field: "x".repeat(50) },
});
const listing = children => ({ kind: "Listing", data: { children } });
const POST_ABC = { kind: "t3", data: { id: "abc123", name: "t3_abc123", subreddit: "test", author: "op", score: 321, num_comments: 157, created_utc: 1735689600, title: "Which face cream actually works for dry skin?", selftext: "Tried five creams, all of them sting.", permalink: "/r/test/comments/abc123/x/", url: "https://www.reddit.com/r/test/comments/abc123/x/", is_self: true } };
const HIDDEN = Array.from({ length: 150 }, (_, i) => "h" + String(i).padStart(3, "0"));

function reddit(u, res) {
  hit("reddit:" + u.pathname);
  if (u.pathname === "/r/test/comments/abc123.json") {
    return json(res, [listing([POST_ABC]), listing([
      rc("c1", "t3_abc123", "The fragrance free one from the pharmacy is the only thing that works for me", 80),
      rc("c2", "t3_abc123", "Slugging with vaseline overnight changed everything", 40),
      rc("c3", "t3_abc123", "Mine stings too, it is the alcohol in it", 30, listing([
        rc("c3a", "t1_c3", "Which brand though? Mine has no alcohol and still stings", 5, listing([
          rc("c3b", "t1_c3a", "Could be the niacinamide, it stings some people", 2, listing([
            { kind: "more", data: { id: "_", parent_id: "t1_c3b", children: [], count: 0 } },
          ])),
        ])),
      ])),
      { kind: "more", data: { id: "m1", parent_id: "t3_abc123", children: HIDDEN, count: 150 } },
    ])]);
  }
  if (u.pathname === "/r/test/comments/abc123/x/c3b.json") {
    return json(res, [listing([POST_ABC]), listing([
      rc("c3b", "t1_c3a", "Could be the niacinamide, it stings some people", 2, listing([
        rc("c3c", "t1_c3b", "Yes! Switched to one without it and the stinging stopped", 7),
        rc("c3d", "t1_c3b", "Patch test everything first", 1),
      ])),
    ])]);
  }
  if (u.pathname === "/api/morechildren.json") {
    const ids = (u.searchParams.get("children") || "").split(",");
    return json(res, { json: { errors: [], data: { things: ids.filter(id => HIDDEN.includes(id)).map(id => rc(id, "t3_abc123", `Hidden comment ${id}: this cream made my skin feel tight by lunchtime`, 1)) } } });
  }
  if (u.pathname.startsWith("/by_id/")) {
    // Titles and comment counts for many threads at once, as the extension asks before grabbing.
    const known = { abc123: [POST_ABC.data.title, 157], ser001: ["Can anything be done for daily incontinence?", 51], ser002: ["Sleep deprivation, a caregiver's take", 46], ser003: ["Is it cruel to take his bed away?", 168] };
    const ids = u.pathname.slice(7).replace(/\.json$/, "").split(",").map(x => x.replace(/^t3_/, ""));
    return json(res, { kind: "Listing", data: { children: ids.filter(id => known[id]).map(id => ({ kind: "t3", data: { id, name: "t3_" + id, title: known[id][0], num_comments: known[id][1] } })) } });
  }
  if (u.pathname === "/search/") {
    // A search results page: each thread has a title link and a comments link, among subreddit and user links.
    const threads = [["ser001", "OldManDog", "Can anything be done for daily incontinence?"], ["ser002", "olddogs", "Sleep deprivation, a caregiver's take"], ["ser003", "seniordogs", "Is it cruel to take his bed away?"]];
    return send(res, 200, "text/html", html(`<h1>Search results</h1>` + threads.map(([id, sub, title]) =>
      `<div><a href="/r/${sub}/">r/${sub}</a> <a href="/user/someone/">u/someone</a>
        <a href="/r/${sub}/comments/${id}/slug/">${title}</a> <a href="/r/${sub}/comments/${id}/slug/#comments">51 comments</a></div>`).join("") +
      `<a href="https://www.reddit.com/">Home</a> <a href="https://example.com/elsewhere">Elsewhere</a>`));
  }
  if (u.pathname === "/r/test/s/SHARE1") return redirect(res, "https://www.reddit.com/r/test/comments/def456/y/");
  if (u.pathname === "/r/test/comments/def456/y/") return send(res, 200, "text/html", html("<h1>Thread page</h1>"));
  if (u.pathname === "/r/test/comments/def456.json") {
    return json(res, [listing([{ kind: "t3", data: { id: "def456", name: "t3_def456", subreddit: "test", author: "op2", score: 12, num_comments: 2, created_utc: 1735689600, title: "Shared thread: is the new formula worse?", selftext: "", permalink: "/r/test/comments/def456/y/", url: "https://www.reddit.com/r/test/comments/def456/y/", is_self: true } }]),
      listing([rc("d1", "t3_def456", "Yes, the new formula pills under makeup", 9), rc("d2", "t3_def456", "No difference for me honestly", 3)])]);
  }
  return send(res, 404, "application/json", "{}");
}

// ---------- TikTok ----------

const TT = {
  "7300000000000000001": { user: "brand", desc: "Our new cream, first impressions\n#skincare", tops: 120 },
  "7300000000000000002": { user: "creator", desc: "Honest review (feed needs signing)", tops: 45, signed: true },
};
const ttComment = (vid, i) => ({
  cid: `${vid.slice(-1)}${String(i).padStart(4, "0")}`, text: `Comment ${i} on ${vid.slice(-1)}: ${i % 2 ? "does it help with redness?" : "my skin loved it"}`,
  create_time: 1735689600 + i * 60, digg_count: i % 13, reply_comment_total: i % 10 === 0 ? 3 : 0,
  user: { unique_id: "fan" + i, nickname: "Fan " + i }, reply_id: "0",
});
const ttReply = (vid, parent, j) => ({
  cid: `${parent}r${j}`, text: `Reply ${j} to ${parent}: same here`, create_time: 1735700000 + j * 60, digg_count: j,
  user: { unique_id: j === 0 ? TT[vid].user : "replier" + j, nickname: "Replier " + j }, reply_id: parent,
});

function tiktokPage(vid) {
  const v = TT[vid];
  const data = { __DEFAULT_SCOPE__: { "webapp.video-detail": { itemInfo: { itemStruct: {
    id: vid, desc: v.desc, createTime: 1735680000, author: { uniqueId: v.user, nickname: v.user.toUpperCase() },
    stats: { diggCount: 5400, commentCount: v.tops + Math.ceil(v.tops / 10) * 3, shareCount: 77, collectCount: 12, playCount: 100000 }, video: { cover: "https://example.com/cover.jpg" },
  } } } } };
  return html(`
    <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(data)}</script>
    <button data-e2e="comment-icon">Comments</button>
    <div id="panel" style="display:none;height:300px;overflow:auto"></div>
    <script>
      var vid = ${JSON.stringify(vid)}, cursor = 0, more = true, loading = false;
      var panel = document.getElementById("panel");
      function el(h) { var d = document.createElement("div"); d.innerHTML = h; return d.firstElementChild; }
      function load() {
        if (!more || loading) return;
        loading = true;
        fetch("/api/comment/list/?aid=1988&aweme_id=" + vid + "&count=20&cursor=" + cursor + "&X-Bogus=signed").then(function (r) { return r.json(); }).then(function (j) {
          j.comments.forEach(function (c) {
            var item = el('<div class="CommentItemWrapper"><a href="/@' + c.user.unique_id + '"><span data-e2e="comment-username-1">' + c.user.nickname + '</span></a>' +
              '<p data-e2e="comment-level-1">' + c.text + '</p><span data-e2e="comment-like-count">' + c.digg_count + '</span><div class="replies"></div>' +
              (c.reply_comment_total ? '<button data-e2e="view-more-1">View ' + c.reply_comment_total + ' replies</button>' : '') + '</div>');
            var b = item.querySelector("button");
            if (b) b.addEventListener("click", function () {
              fetch("/api/comment/list/reply/?aid=1988&item_id=" + vid + "&comment_id=" + c.cid + "&count=20&cursor=0&X-Bogus=signed").then(function (r) { return r.json(); }).then(function (rj) {
                rj.comments.forEach(function (r) {
                  item.querySelector(".replies").append(el('<div><a href="/@' + r.user.unique_id + '"><span data-e2e="comment-username-2">' + r.user.nickname + '</span></a><p data-e2e="comment-level-2">' + r.text + '</p></div>'));
                });
                b.textContent = "Hide";
              });
            });
            panel.append(item);
          });
          cursor = j.cursor; more = j.has_more; loading = false;
        });
      }
      document.querySelector('[data-e2e="comment-icon"]').addEventListener("click", function () { panel.style.display = "block"; load(); });
      panel.addEventListener("scroll", function () { if (panel.scrollTop + panel.clientHeight > panel.scrollHeight - 50) load(); });
    </script>`);
}

function tiktok(u, res) {
  const pm = u.pathname.match(/^\/@[^/]+\/video\/(\d+)/);
  if (pm && TT[pm[1]]) return send(res, 200, "text/html", tiktokPage(pm[1]));
  if (u.pathname === "/api/comment/list/" || u.pathname === "/api/comment/list/reply/") {
    const reply = u.pathname.endsWith("reply/"), vid = u.searchParams.get(reply ? "item_id" : "aweme_id"), v = TT[vid];
    if (!v) return json(res, { comments: null });
    hit(`tiktok:${reply ? "reply" : "list"}:${u.searchParams.has("X-Bogus") ? "signed" : "direct"}`);
    if (v.signed && !u.searchParams.has("X-Bogus")) return send(res, 200, "application/json", "");
    const cursor = Number(u.searchParams.get("cursor")) || 0, count = Number(u.searchParams.get("count")) || 20;
    if (reply) {
      const parent = u.searchParams.get("comment_id");
      return json(res, { comments: [0, 1, 2].map(j => ttReply(vid, parent, j)), cursor: 3, has_more: false });
    }
    const end = Math.min(cursor + count, v.tops);
    return json(res, { comments: Array.from({ length: end - cursor }, (_, k) => ttComment(vid, cursor + k)), cursor: end, has_more: end < v.tops, total: v.tops });
  }
  return send(res, 404, "text/html", html("Not found"));
}

// ---------- Trustpilot ----------

const TP_COUNTS = { 5: 45, 4: 10, 3: 5, 2: 0, 1: 25 };
const tpReview = (stars, i) => ({
  id: `${stars}f${String(i).padStart(5, "0")}aa`, rating: stars, title: `${stars} star title ${i}`,
  text: stars >= 4 ? `Fast delivery and great support, order ${i}` : `Parcel ${i} never arrived and nobody replied to my emails`,
  likes: i % 4, language: "en", consumer: { displayName: `Reviewer ${stars}-${i}`, countryCode: "AU", numberOfReviews: 3 },
  dates: { publishedDate: "2025-02-01T10:00:00.000Z", experiencedDate: "2025-01-20T00:00:00.000Z" },
  labels: { verification: { isVerified: i % 2 === 0 } }, reply: i % 4 === 0 ? { message: `Thanks for the feedback ${i}`, publishedDate: "2025-02-02T10:00:00.000Z" } : null,
});

function trustpilot(u, res) {
  if (u.pathname === "/review/example.com") {
    const stars = Number(u.searchParams.get("stars")) || 0, page = Number(u.searchParams.get("page")) || 1;
    hit(`trustpilot:${stars}:${page}`);
    const all = stars ? Array.from({ length: TP_COUNTS[stars] }, (_, i) => tpReview(stars, i)) : [];
    const pageProps = {
      businessUnit: { displayName: "Example Store", trustScore: 3.8, stars: 4, numberOfReviews: 200, websiteUrl: "https://example.com" },
      reviews: all.slice((page - 1) * 20, page * 20), filters: { pagination: { totalPages: Math.ceil(all.length / 20) } },
    };
    return send(res, 200, "text/html", html(`<h1>Example Store</h1><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script>`));
  }
  if (u.pathname === "/review/cards.com") {
    const stars = Number(u.searchParams.get("stars")) || 5;
    const cards = [0, 1, 2].map(i => `<article data-service-review-card-paper="true">
      <span data-consumer-name-typography="true">Card person ${stars}-${i}</span><span data-consumer-country-typography="true">GB</span>
      <div data-service-review-rating="${stars}"><img alt="Rated ${stars} out of 5 stars"></div>
      <time datetime="2025-03-0${i + 1}T09:00:00.000Z"></time>
      <a href="/reviews/${stars}c${i}c0ffee"><h2 data-service-review-title-typography="true">Card title ${stars}-${i}</h2></a>
      <p data-service-review-text-typography="true">Card text ${stars}-${i}<br>with a second line</p>
      <p data-service-review-date-of-experience-typography="true">Date of experience: March 01, 2025</p></article>`).join("");
    return send(res, 200, "text/html", html(`<h1>Cards Co</h1>${cards}`));
  }
  return send(res, 404, "text/html", html("Not found"));
}

// ---------- YouTube API ----------

function youtube(u, res) {
  const kind = u.pathname.replace("/youtube/v3/", "");
  hit("youtube:" + kind);
  if (!u.searchParams.get("key")) return json(res, { error: { errors: [{ reason: "keyInvalid" }], message: "API key not valid" } }, 400);
  if (kind === "videos") {
    const id = u.searchParams.get("id");
    return json(res, { items: [{ snippet: { title: id === "noComments1" ? "Video with comments off" : "Face cream review video", channelTitle: "Skin Channel", channelId: "UCskin", description: "My review", publishedAt: "2025-01-01T00:00:00Z", thumbnails: { high: { url: "https://i.ytimg.com/x.jpg" } } }, statistics: { viewCount: "1000", likeCount: "50", commentCount: "142" } }] });
  }
  if (kind === "commentThreads") {
    if (u.searchParams.get("videoId") === "noComments1") return json(res, { error: { errors: [{ reason: "commentsDisabled" }], message: "comments disabled" } }, 403);
    const second = u.searchParams.get("pageToken") === "p2", n = second ? 30 : 100, base = second ? 100 : 0;
    return json(res, {
      nextPageToken: second ? undefined : "p2",
      items: Array.from({ length: n }, (_, k) => {
        const i = base + k, id = "yt" + i, total = i === 0 ? 8 : i === 1 ? 2 : 0;
        return { snippet: { totalReplyCount: total, topLevelComment: { id, snippet: { authorDisplayName: "Viewer " + i, textOriginal: `YouTube comment ${i}: does it work on oily skin?`, likeCount: i % 9, publishedAt: "2025-01-02T00:00:00Z", authorChannelId: { value: "UCv" + i } } } },
          replies: total ? { comments: Array.from({ length: Math.min(total, 5) }, (_, j) => ({ id: `${id}.r${j}`, snippet: { authorDisplayName: "R" + j, textOriginal: `Reply ${j}`, likeCount: 0, publishedAt: `2025-01-03T00:00:0${j}Z` } })) } : undefined };
      }),
    });
  }
  if (kind === "comments") {
    const parent = u.searchParams.get("parentId");
    return json(res, { items: Array.from({ length: 8 }, (_, j) => ({ id: `${parent}.r${j}`, snippet: { authorDisplayName: "R" + j, textOriginal: `Reply ${j}`, likeCount: 0, publishedAt: `2025-01-03T00:00:0${j}Z` } })) });
  }
  return json(res, {}, 404);
}

// ---------- Amazon's media servers ----------

// Photos are a few bytes named after themselves; an .mp4 is "MP4:<id>"; a stream is a master playlist pointing at a
// fragmented-MP4 playlist of an init piece and two segments, which join to "INIT|SEG1|SEG2|".
function media(u, res) {
  const p = u.pathname;
  hit("media");
  if (/^\/images\/I\/.+\.jpg$/.test(p)) return sendBytes(res, "image/jpeg", "JPEG:" + p.split("/").pop());
  if (/\.mp4$/.test(p) && !/\/(init)\.mp4$/.test(p)) return sendBytes(res, "video/mp4", "MP4:" + p.split("/").pop());
  if (p.endsWith("/master.m3u8")) return send(res, 200, "application/vnd.apple.mpegurl", "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\nhigh/index.m3u8\n");
  if (p.endsWith("/high/index.m3u8")) return send(res, 200, "application/vnd.apple.mpegurl", '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\nseg1.m4s\n#EXTINF:4,\nseg2.m4s\n#EXT-X-ENDLIST\n');
  if (p.endsWith("/high/init.mp4")) return sendBytes(res, "video/mp4", "INIT|");
  if (p.endsWith("/high/seg1.m4s")) return sendBytes(res, "video/iso.segment", "SEG1|");
  if (p.endsWith("/high/seg2.m4s")) return sendBytes(res, "video/iso.segment", "SEG2|");
  return send(res, 404, "text/plain", "no such file");
}

// ---------- the Notion API ----------

// Records every call in state.notion: { method, path, auth, body }. Uploads get ids fu_1, fu_2 ...; pages page_1 ...;
// blocks blk_1 ... (returned for each appended block, so children can be added under them).
let notionN = 0;
function notion(req, u, res) {
  const chunks = [];
  req.on("data", c => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks), type = req.headers["content-type"] || "";
    let body = null;
    if (/json/.test(type)) { try { body = JSON.parse(raw.toString("utf8")); } catch {} }
    else if (/multipart/.test(type)) body = { multipart: raw.toString("latin1") };
    const call = { method: req.method, path: u.pathname, auth: req.headers.authorization || "", version: req.headers["notion-version"] || "", body };
    state.notion.push(call);
    if (call.auth !== "Bearer ntn_test") return json(res, { object: "error", code: "unauthorized", message: "API token is invalid." }, 401);
    let m;
    if (req.method === "GET" && (m = u.pathname.match(/^\/v1\/pages\/(.+)$/))) return json(res, { object: "page", id: m[1] });
    if (req.method === "POST" && u.pathname === "/v1/file_uploads") return json(res, { object: "file_upload", id: "fu_" + ++notionN, status: "pending" });
    if (req.method === "POST" && /^\/v1\/file_uploads\/[^/]+\/send$/.test(u.pathname)) return json(res, { object: "file_upload", status: "uploaded" });
    if (req.method === "POST" && u.pathname === "/v1/pages") { const id = "page_" + ++notionN; return json(res, { object: "page", id, url: "https://www.notion.so/" + id }); }
    if (req.method === "PATCH" && /^\/v1\/blocks\/[^/]+\/children$/.test(u.pathname))
      return json(res, { object: "list", results: (body && body.children || []).map(c => ({ object: "block", id: "blk_" + ++notionN, type: c.type })) });
    return json(res, { object: "error", code: "object_not_found", message: "Not found" }, 404);
  });
}

// ---------- server plumbing ----------

function send(res, status, type, body) { res.writeHead(status, { "content-type": type + "; charset=utf-8", "cache-control": "no-store" }); res.end(body); }
function json(res, obj, status = 200) { send(res, status, "application/json", JSON.stringify(obj)); }
function sendBytes(res, type, text) { res.writeHead(200, { "content-type": type, "cache-control": "no-store" }); res.end(Buffer.from(text)); }
function redirect(res, to) { res.writeHead(302, { location: to }); res.end(); }

function handler(req, res) {
  const host = (req.headers.host || "").split(":")[0];
  const u = new URL(req.url, "https://" + host);
  if (u.pathname === "/favicon.ico") return send(res, 404, "text/plain", "");
  if (host === "amzn.to") return redirect(res, "https://www.amazon.com.au/dp/B0TEST0003?ref=short");
  if (host.endsWith("amazon.com.au")) return amazon(u, res);
  if (host.endsWith("reddit.com")) return reddit(u, res);
  if (host.endsWith("tiktok.com")) return tiktok(u, res);
  if (host.endsWith("trustpilot.com")) return trustpilot(u, res);
  if (host === "www.googleapis.com") return youtube(u, res);
  if (host === "m.media-amazon.com") return media(u, res);
  if (host === "api.notion.com") return notion(req, u, res);
  send(res, 404, "text/plain", "unknown host " + host);
}

const HOSTS = ["www.amazon.com.au", "amzn.to", "www.reddit.com", "www.tiktok.com", "www.trustpilot.com", "uk.trustpilot.com", "www.googleapis.com", "m.media-amazon.com", "api.notion.com"];
module.exports = { handler, state, HOSTS, AMZ, TT, TP_COUNTS, HIDDEN };

// Stand-ins for the five sites, served over local HTTPS. Chrome is pointed at them with --host-resolver-rules, so the
// extension talks to "www.amazon.com.au" etc. exactly as it would for real. They copy the structure the engines rely
// on (data-hook attributes, __NEXT_DATA__, TikTok's feed endpoints, Reddit's .json and morechildren, the YouTube API),
// including the awkward cases: ignored star filters, a sign-in wall, a blocked TikTok feed, cards-only Trustpilot pages.

const state = { amazonLoggedIn: false, hits: {} };
const hit = k => { state.hits[k] = (state.hits[k] || 0) + 1; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const html = body => `<!doctype html><html><head><meta charset="utf-8"></head><body>${body}</body></html>`;

// ---------- Amazon ----------

const AMZ = {
  B0TEST0001: { title: "Hydrating Face Cream 50ml", counts: { 5: 150, 4: 25, 3: 12, 2: 0, 1: 30 } },
  B0TEST0002: { title: "Night Serum (star filter in the address is ignored)", counts: { 5: 8, 4: 8, 3: 8, 2: 8, 1: 8 }, ignoresUrlFilter: true },
  B0TEST0003: { title: "Lip Balm (from a short link)", counts: { 5: 5, 4: 5, 3: 5, 2: 5, 1: 5 } },
  B0SIGNIN01: { title: "Sunscreen (needs sign-in)", counts: { 5: 3, 4: 3, 3: 3, 2: 3, 1: 3 }, signin: true },
};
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
    <span data-hook="helpful-vote-statement">${i % 3 === 0 ? "One person found this helpful" : (i % 3) + " people found this helpful"}</span>
  </div>`;
}
const amzList = (asin, star, from, n) => {
  const p = AMZ[asin], out = [];
  const stars = star ? [star] : [5, 4, 3, 2, 1];
  for (const s of stars) for (let i = 0; i < p.counts[s]; i++) out.push([s, i]);
  return out.slice(from, from + n).map(([s, i]) => amzReview(asin, s, i)).join("");
};
const amzTotal = (asin, star) => star ? AMZ[asin].counts[star] : Object.values(AMZ[asin].counts).reduce((a, b) => a + b, 0);

function amazonPage(asin, star) {
  const p = AMZ[asin], shown = Math.min(10, amzTotal(asin, star));
  return html(`
    <a data-hook="product-link" href="/dp/${asin}">${esc(p.title)}</a>
    <span data-hook="rating-out-of-text">4.4 out of 5</span>
    <div data-hook="total-review-count">2,345 global ratings</div>
    <select name="filterByStar"><option value="all_stars">All</option>${Object.keys(STAR).map(v => `<option value="${v}">${v}</option>`).join("")}</select>
    <div id="list">${amzList(asin, star, 0, 10)}</div>
    <span data-hook="show-more-button" class="a-button" style="display:${shown < amzTotal(asin, star) ? "inline-block" : "none"}"><span class="a-button-inner"><input class="a-button-input" type="submit"><span class="a-button-text">Show more reviews</span></span></span>
    <script>
      var asin = ${JSON.stringify(asin)}, star = ${star || 0}, shown = ${shown}, total = ${amzTotal(asin, star)};
      var btn = document.querySelector('[data-hook="show-more-button"]');
      btn.addEventListener("click", function () {
        fetch("/mock/amz-more?asin=" + asin + "&star=" + star + "&from=" + shown).then(function (r) { return r.text(); }).then(function (t) {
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
    return send(res, 200, "text/html", amazonPage(asin, p.ignoresUrlFilter ? 0 : star));
  }
  if (u.pathname === "/mock/amz-more") {
    const asin = u.searchParams.get("asin"), star = Number(u.searchParams.get("star")), from = Number(u.searchParams.get("from"));
    return send(res, 200, "text/html", amzList(asin, star, from, 10));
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

// ---------- server plumbing ----------

// ---------- Ulta (reviews from PowerReviews) ----------

// pimprod1000001's review widget loads its reviews when scrolled into view; pimprod1000002's widget never does, so
// the grab has to find the review service's address in the page's own config.
const ULTA = {
  pimprod1000001: { title: "Hydrating Facial Cleanser", brand: "CeraVe", reviews: 60, widget: true },
  pimprod1000002: { title: "Lash Paradise Mascara", brand: "L'Oreal", reviews: 30, widget: false },
};
const PR = "https://display.powerreviews.com/m/9999/l/en_US/product/";
const PR_KEY = "00000000-1111-2222-3333-444444444444";

function ultaPage(id) {
  const p = ULTA[id];
  const ld = { "@context": "https://schema.org", "@type": "Product", name: p.title, brand: { "@type": "Brand", name: p.brand }, image: "https://images.example/" + id + ".jpg", aggregateRating: { ratingValue: 4.6, reviewCount: p.reviews } };
  return html(`<h1><span>${esc(p.brand)}</span>\n${esc(p.title)}</h1>
    <script type="application/ld+json">${JSON.stringify(ld)}</script>
    <script>window.__CONFIG__ = { powerReviews: { "merchantId": "9999", "apiKey": "${PR_KEY}", "locale": "en_US" } };</script>
    <div style="height:3000px">Product details</div>
    <div id="reviews" style="height:400px">Reviews</div>
    <script>
      if (${p.widget}) new IntersectionObserver(function (e, o) {
        if (!e[0].isIntersecting) return;
        o.disconnect();
        fetch("${PR}${id}/reviews?apikey=${PR_KEY}&paging.from=0&paging.size=10&filters=&search=&sort=Newest&image_only=false&page_locale=en_US&_noconfig=true")
          .then(function (r) { return r.json(); }).then(function (j) { document.getElementById("reviews").textContent = j.results[0].reviews.length + " reviews"; });
      }).observe(document.getElementById("reviews"));
    </script>`);
}

function ultaReview(id, i) {
  const rating = (i % 5) + 1;
  return {
    review_id: Number(id.slice(-1)) * 100000 + i,
    details: {
      nickname: `Shopper ${i}`, location: i % 2 ? "Austin, TX" : "", headline: `Headline ${i}`,
      comments: rating > 3 ? `Review ${i}: gentle and hydrating, my skin loves it` : `Review ${i}: broke me out, would not buy again`,
      created_date: Date.UTC(2025, 0, 1) + i * 86400000, bottom_line: rating > 3 ? "Yes" : "No",
      properties: [{ key: "pros", label: "Pros", value: ["Gentle", "Hydrating"] }, { key: "skin_type", label: "Skin Type", value: ["Dry"] }],
    },
    badges: { is_verified_buyer: i % 3 === 0 }, metrics: { rating, helpful_votes: i % 4, not_helpful_votes: 0 },
    media: i % 10 === 0 ? [{ type: "image", uri: `https://images.example/r${i}.jpg` }] : [],
    responses: i % 5 === 0 ? [{ response: `Thanks for your review, Shopper ${i}!`, created_date: Date.UTC(2025, 1, 1) }] : [],
  };
}

function ulta(u, res) {
  const m = u.pathname.match(/((?:pim|xlsimp)prod\d+)/i);
  if (u.hostname === "www.ulta.com" && m && ULTA[m[1]]) { hit("ulta:page:" + m[1]); return send(res, 200, "text/html", ultaPage(m[1])); }
  const api = u.pathname.match(/^\/m\/9999\/l\/en_US\/product\/([^\/]+)\/reviews$/);
  if (u.hostname === "display.powerreviews.com" && api && ULTA[api[1]]) {
    if (u.searchParams.get("apikey") !== PR_KEY) return json(res, { message: "bad key" }, 401, true);
    const p = ULTA[api[1]], from = Number(u.searchParams.get("paging.from")) || 0, size = Number(u.searchParams.get("paging.size")) || 10;
    hit(`ulta:api:${api[1]}:${from}`);
    const reviews = Array.from({ length: p.reviews }, (_, i) => ultaReview(api[1], i)).reverse().slice(from, from + size);
    return json(res, {
      paging: { total_results: p.reviews, page_size: size, current_page_number: Math.floor(from / size) + 1, pages_total: Math.ceil(p.reviews / size) },
      results: [{ page_id: api[1], rollup: { average_rating: 4.6, review_count: p.reviews, recommended_ratio: 0.9, name: p.title }, reviews }],
    }, 200, true);
  }
  return send(res, 404, "text/html", html("Not found"));
}

function send(res, status, type, body) { res.writeHead(status, { "content-type": type + "; charset=utf-8", "cache-control": "no-store" }); res.end(body); }
function json(res, obj, status = 200, cors = false) {
  if (cors) res.setHeader("access-control-allow-origin", "*");
  send(res, status, "application/json", JSON.stringify(obj));
}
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
  if (host.endsWith("ulta.com") || host.endsWith("powerreviews.com")) return ulta(u, res);
  if (host === "www.googleapis.com") return youtube(u, res);
  send(res, 404, "text/plain", "unknown host " + host);
}

const HOSTS = ["www.amazon.com.au", "amzn.to", "www.reddit.com", "www.tiktok.com", "www.trustpilot.com", "uk.trustpilot.com", "www.googleapis.com", "www.ulta.com", "display.powerreviews.com"];
module.exports = { handler, state, HOSTS, AMZ, TT, TP_COUNTS, HIDDEN, ULTA };

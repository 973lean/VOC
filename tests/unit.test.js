// Unit tests for the shared code (lib/core.js). Run: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../extension/lib/core.js");
const engines = require("../extension/lib/engines.js");

// ---------- fixtures ----------

const t1 = (id, parent, author, score, body, replies = "") => ({
  kind: "t1", data: { id, name: "t1_" + id, parent_id: parent, author, score, created_utc: 1700000000 + score, body, permalink: `/r/skincare/comments/abc/best/${id}/`, replies },
});
const redditPage = () => [
  { data: { children: [{ kind: "t3", data: { id: "abc", name: "t3_abc", subreddit: "skincare", author: "op", score: 100, num_comments: 7, created_utc: 1700000000, title: "Best moisturiser for dry skin?", selftext: "I have very dry skin and nothing has worked for me so far", permalink: "/r/skincare/comments/abc/best/", url: "https://www.reddit.com/r/skincare/comments/abc/best/", is_self: true } }] } },
  { data: { children: [
    t1("c1", "t3_abc", "u1", 50, "CeraVe cream changed my life honestly, no more flakes at all", { data: { children: [
      t1("c2", "t1_c1", "u2", 5, "Same here, but it broke me out after two weeks"),
      { kind: "more", data: { id: "_", parent_id: "t1_c2", children: [], count: 0 } },
    ] } }),
    t1("c3", "t3_abc", "AutoModerator", 1, "Please read the subreddit rules before posting anything here"),
    t1("c4", "t3_abc", "u4", 2, "😂😂"),
    t1("c7", "t3_abc", "u7", 3, "CeraVe cream changed my life honestly, no more flakes at all!"),
    { kind: "more", data: { id: "m1", parent_id: "t3_abc", children: ["c5", "c6"], count: 2 } },
  ] } },
];

const amazonData = (n = 3, start = 0) => ({
  source: core.AMZ_SOURCE, product: { asin: "B0TEST0001", host: "amazon.com.au", title: "Hydrating Face Cream 50ml", rating: 4.3, ratingCount: 12345, image: "" },
  reviews: Array.from({ length: n }, (_, i) => ({
    id: "R" + (start + i), author: "Buyer " + (start + i), rating: (i % 5) + 1, title: `Review title ${start + i}`,
    date: "Reviewed in Australia on 3 March 2025", verified: true, variant: "Size: 50ml", helpful: i % 7,
    text: `This cream ${["broke me out badly", "smells odd but works", "is fine for the price", "soaked in quickly and lasted", "fixed my dry patches in a week"][i % 5]}, review number ${start + i} with some extra words about texture and scent.`,
    images: [], link: "",
  })),
});

const tiktokData = () => ({
  source: core.TT_SOURCE,
  video: { id: "7300000000000000001", url: "https://www.tiktok.com/@brand/video/7300000000000000001", author: "brand", caption: "Our new cream\n#skincare", likes: 900, commentCount: 3 },
  comments: [
    { id: "1", parentId: "", author: "fan", name: "Fan", text: "Does it work on eczema though? Asking for my kid", likes: 12, replyCount: 1, time: "2025-01-02T03:04:05.000Z" },
    { id: "2", parentId: "1", author: "brand", name: "Brand", text: "Yes! It is fragrance free and gentle", likes: 3, replyCount: "", time: "2025-01-02T05:00:00.000Z" },
    { id: "3", parentId: "", author: "other", name: "Other", text: "Bought it, my skin has never felt this soft", likes: 40, replyCount: 0, time: "2025-01-03T00:00:00.000Z" },
  ],
});

const trustpilotData = () => ({
  source: core.TP_SOURCE,
  company: { id: "example.com", name: "Example", trustScore: 3.9, reviewCount: 800, url: "https://www.trustpilot.com/review/example.com" },
  reviews: [
    { id: "aa1", author: "Kim", country: "AU", rating: 1, title: "Never arrived", text: "Waited six weeks and support never answered my emails", likes: 4, published: "2025-02-01T10:00:00.000Z", experienced: "2025-01-20", verified: true, reply: { text: "Sorry Kim, please contact us again", time: "2025-02-02T10:00:00.000Z" }, link: "https://www.trustpilot.com/reviews/aa1" },
    { id: "aa2", author: "Lee", country: "GB", rating: 5, title: "Great", text: "Arrived quickly and the quality is better than expected", likes: 0, published: "2025-02-03T10:00:00.000Z", experienced: "2025-01-28", verified: false, reply: null, link: "https://www.trustpilot.com/reviews/aa2" },
  ],
});

const ultaData = () => ({
  source: core.ULTA_SOURCE,
  product: { id: "pimprod2001720", title: "Hydrating Facial Cleanser", brand: "CeraVe", rating: 4.7, reviewCount: 5000, recommended: "93%", url: "https://www.ulta.com/p/hydrating-facial-cleanser-pimprod2001720" },
  reviews: [
    { id: "301", author: "Jen", location: "Austin, TX", rating: 5, title: "Holy grail", text: "Gentle and doesn't strip my skin", helpful: 7, notHelpful: 1, published: "2025-03-01T12:00:00.000Z", verified: true, recommends: "yes", details: "Pros: Gentle, Hydrating | Skin type: Dry", images: ["https://images.example/a.jpg"], reply: { text: "So glad you love it, Jen!", time: "2025-03-02T12:00:00.000Z", author: "CeraVe" } },
    { id: "302", author: "Sam", location: "", rating: 2, title: "Not for oily skin", text: "Left a film on my face", helpful: 0, notHelpful: 0, published: "2025-03-03T12:00:00.000Z", verified: false, recommends: "no", details: "", images: [], reply: null, syndicated: "cerave.com" },
  ],
});

const addOne = (fn, data, key) => { const m = new Map(); fn(m, data, key); return m.get(key); };
const unified = (platform, t) => core.unifiedFromLean(platform, core.buildRows(platform, t, "lean"));

// ---------- core additions ----------

test("redditMissing lists hidden comment IDs and continue-thread links; morechildren results merge in", () => {
  const store = new Map();
  let t = core.addThread(store, redditPage());
  const miss = core.redditMissing(t);
  assert.deepEqual(miss.ids, ["c5", "c6"]);
  assert.deepEqual(miss.links, ["https://www.reddit.com/r/skincare/comments/abc/best/c2.json?limit=500&raw_json=1"]);
  const things = [t1("c5", "t3_abc", "u5", 9, "Vanicream is cheaper and works just as well for me"), t1("c6", "t3_abc", "u6", 1, "Try slugging with vaseline at night")];
  core.addThread(store, [{ data: { children: [{ kind: "t3", data: t.post }] } }, { data: { children: things } }]);
  t = store.get("t3_abc");
  assert.equal(t.comments.size, 7);
  assert.deepEqual(core.redditMissing(t).ids, []);
});

test("packThread/unpackThread survive JSON and give the same rows", () => {
  for (const [platform, t] of [
    ["reddit", core.addThread(new Map(), redditPage())],
    ["amazon", addOne(core.addAmazon, amazonData(), "amz_B0TEST0001")],
    ["tiktok", addOne(core.addTikTok, tiktokData(), "tt_7300000000000000001")],
    ["trustpilot", addOne(core.addTrustpilot, trustpilotData(), "tp_example.com")],
    ["ulta", addOne(core.addUlta, ultaData(), "ulta_pimprod2001720")],
  ]) {
    const back = core.unpackThread(JSON.parse(JSON.stringify(core.packThread(t))));
    for (const layout of ["lean", "wide"]) assert.deepEqual(core.buildRows(platform, back, layout, true), core.buildRows(platform, t, layout, true), platform + " " + layout);
  }
});

test("threadSummary gives title, count and the site's total", () => {
  assert.deepEqual(core.threadSummary("amazon", addOne(core.addAmazon, amazonData(4), "amz_B0TEST0001")), { title: "Hydrating Face Cream 50ml", items: 4, total: 12345 });
  const r = core.threadSummary("reddit", core.addThread(new Map(), redditPage()));
  assert.equal(r.items, 5);
  assert.equal(r.hidden, 3);
});

test("unifiedFromLean maps every platform onto the combined columns", () => {
  const amz = unified("amazon", addOne(core.addAmazon, amazonData(2), "amz_B0TEST0001"));
  assert.equal(amz[0].Type, "product");
  assert.equal(amz[0].Replies, 12345);
  assert.equal(amz[1].Source_title, "Hydrating Face Cream 50ml");
  assert.equal(amz[2].Likes, 1);
  assert.equal(amz[1].Variant, "Size: 50ml");
  const tt = unified("tiktok", addOne(core.addTikTok, tiktokData(), "tt_7300000000000000001"));
  assert.equal(tt[0].Source_title, "Our new cream");
  assert.equal(tt[2].Is_owner, "yes");           // the creator's reply
  assert.equal(tt[1].Is_owner, "");
  const tp = unified("trustpilot", addOne(core.addTrustpilot, trustpilotData(), "tp_example.com"));
  assert.deepEqual(tp.map(r => r.Type), ["company", "review", "reply", "review"]);
  assert.equal(tp[2].Is_owner, "yes");
  const ul = unified("ulta", addOne(core.addUlta, ultaData(), "ulta_pimprod2001720"));
  assert.deepEqual(ul.map(r => r.Type), ["product", "review", "reply", "review"]);
  assert.equal(ul[2].Is_owner, "yes");
  assert.equal(ul[1].Community, "CeraVe");
  assert.equal(ul[1].Likes, 7);
  assert.equal(ul[1].Country, "Austin, TX");
  const rd = unified("reddit", core.addThread(new Map(), redditPage()));
  assert.equal(rd[0].Community, "r/skincare");
  assert.ok(rd.every(r => Object.keys(r).join() === core.UNIFIED_COLUMNS.join()));
});

test("YouTube fetch still works against a mocked API", async () => {
  const pages = {
    videos: { items: [{ snippet: { title: "Review", channelTitle: "Chan", channelId: "UC1" }, statistics: { commentCount: "2" } }] },
    commentThreads: { items: [{ snippet: { totalReplyCount: 0, topLevelComment: { id: "y1", snippet: { authorDisplayName: "A", textOriginal: "Great video, the cream works", likeCount: 3, publishedAt: "2025-01-01T00:00:00Z" } } } }] },
  };
  const fetchFn = async url => ({ ok: true, json: async () => pages[url.match(/v3\/(\w+)/)[1]] });
  const t = await core.ytFetchVideo(fetchFn, "abcdefghijk", "key");
  assert.equal(t.comments.size, 1);
  assert.equal(unified("youtube", t)[1].Text, "Great video, the cream works");
});

test("engine functions are self-contained enough to be serialised", () => {
  for (const [name, fn] of Object.entries(engines)) {
    const src = fn.toString();
    assert.doesNotThrow(() => new Function("return (" + src + ")"), name);
    for (const outside of ["core.", "chrome.", "patchJob", "parseLink", "addThread"]) assert.ok(!src.includes(outside), `${name} uses ${outside}`);
  }
});

// ---------- Ulta ----------

test("Ulta links parse from product pages, old addresses and any slug", () => {
  const a = core.parseLink("https://www.ulta.com/p/hydrating-facial-cleanser-pimprod2001720?sku=2501234");
  assert.equal(a.platform, "ulta");
  assert.equal(a.id, "pimprod2001720");
  assert.equal(a.key, "ulta:pimprod2001720");
  assert.equal(a.url, "https://www.ulta.com/p/hydrating-facial-cleanser-pimprod2001720#ctc=pimprod2001720");
  assert.equal(core.parseLink("ulta.com/p/the-one-xlsImpprod18731117").id, "xlsImpprod18731117");
  assert.equal(core.parseLink("https://www.ulta.com/productDetail.jsp?productId=xlsImpprod3410039").id, "xlsImpprod3410039");
  assert.equal(core.parseLink("https://www.ulta.com/p/pimprod2001720").key, a.key);
  assert.equal(core.parseLink("https://www.ulta.com/brand/cerave"), null);
  assert.equal(core.storeKey(a), "ulta_pimprod2001720");
});

test("Ulta grabs merge, and Lean/Wide rows carry the review, its details and the brand's reply", () => {
  const store = new Map(), d = ultaData();
  core.addUlta(store, { ...d, reviews: d.reviews.slice(0, 1) }, "ulta_x");
  const { t, added } = core.addUlta(store, d, "ulta_x");
  assert.equal(added, 1);
  assert.equal(t.reviews.size, 2);
  assert.deepEqual(core.threadSummary("ulta", t), { title: "CeraVe Hydrating Facial Cleanser", items: 2, total: 5000 });
  const lean = core.buildRows("ulta", t, "lean");
  assert.deepEqual(lean.map(r => [r.Type, r.Depth, r.Parent_ID]), [["product", 0, ""], ["review", 1, "pimprod2001720"], ["reply", 2, "301"], ["review", 1, "pimprod2001720"]]);
  assert.equal(lean[0].Recommends, "93%");
  assert.equal(lean[1].Time, "2025-03-01 12:00:00");
  assert.equal(lean[1].Details, "Pros: Gentle, Hydrating | Skin type: Dry");
  assert.equal(lean[1].Verified, "yes");
  assert.equal(lean[2].Author, "CeraVe");
  const wide = core.buildRows("ulta", t, "wide", false);
  assert.equal(wide.length, 3);
  assert.equal(wide[1].Brand_reply, "So glad you love it, Jen!");
  assert.equal(wide[2].Syndicated_from, "cerave.com");
  assert.equal(wide[2].Recommends, "no");
  const csv = core.toCsv(lean, core.COLUMN_SETS.ulta.lean);
  assert.ok(csv.split("\r\n")[0].endsWith("Recommends,Location,Details,Media,Link"));
});

// Unit tests for the shared code (lib/core.js). Run: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../extension/lib/core.js");
const engines = require("../extension/lib/engines.js");
const assets = require("../extension/lib/assets.js");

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

// ---------- Amazon Assets ----------

const mediaData = () => {
  const d = amazonData(4);
  d.product.image = "https://m.media-amazon.com/images/I/main.jpg";
  d.reviews[0].images = ["https://m.media-amazon.com/images/I/a.jpg", "https://m.media-amazon.com/images/I/b.png"];
  d.reviews[0].videos = ["https://m.media-amazon.com/images/S/vse/v1.mp4"];
  d.reviews[4 - 1].images = ["https://m.media-amazon.com/images/I/c.jpg"];
  d.reviews[2].videos = ["https://m.media-amazon.com/images/S/vse/v2.m3u8"];
  d.reviews[2].text = "Long ".repeat(900);   // 4,500 characters: more than one Notion text piece
  return d;
};

test("Amazon links pasted on the Assets page are filed under Amazon Assets with their own key", () => {
  const a = core.parseLinkFor("https://www.amazon.com.au/Cream/dp/B0TEST0001/ref=x", "assets");
  assert.equal(a.platform, "assets");
  assert.equal(a.key, "amza:B0TEST0001");
  assert.equal(core.storeKey(a), "amza_B0TEST0001");
  assert.equal(core.parseLinkFor("https://www.amazon.com.au/dp/B0TEST0001").platform, "amazon");
  assert.equal(core.parseLinkFor("https://amzn.to/abc", "assets").platform, "assets");
  assert.equal(core.parseLinkFor("https://www.reddit.com/r/a/comments/abc123/x/", "assets").platform, "reddit");
});

test("a regrab adds photos and videos to reviews already seen", () => {
  const store = new Map();
  core.addAmazon(store, amazonData(2), "amza_B0TEST0001");
  const d = amazonData(2);
  d.reviews[1].images = ["https://m.media-amazon.com/images/I/new.jpg"];
  d.reviews[1].videos = ["https://m.media-amazon.com/v.mp4"];
  const { added } = core.addAmazon(store, d, "amza_B0TEST0001");
  assert.equal(added, 0);
  const r = store.get("amza_B0TEST0001").reviews.get("R1");
  assert.deepEqual([r.images, r.videos], [["https://m.media-amazon.com/images/I/new.jpg"], ["https://m.media-amazon.com/v.mp4"]]);
  const s = core.threadSummary("assets", store.get("amza_B0TEST0001"));
  assert.deepEqual([s.photos, s.videos], [1, 1]);
  assert.match(core.buildRows("assets", store.get("amza_B0TEST0001"), "lean")[2].Media, /new\.jpg\nhttps:\/\/m\.media-amazon\.com\/v\.mp4/);
});

test("assetsOf names every photo and video by star rating and review, best reviews first", () => {
  const t = addOne(core.addAmazon, mediaData(), "amza_B0TEST0001");
  const { photos, videos } = assets.assetsOf(t);
  assert.deepEqual(photos.map(a => a.file), ["photos/4star_R3_1.jpg", "photos/1star_R0_1.jpg", "photos/1star_R0_2.png"]);
  assert.deepEqual(videos.map(a => [a.file, a.stream]), [["videos/3star_R2_1.mp4", true], ["videos/1star_R0_1.mp4", false]]);
  assert.equal(assets.productFolder(t), "Hydrating Face Cream 50ml (B0TEST0001)");
  assert.equal(assets.safeName('a/b:c*d?"e<f>|g. '), "a b c d e f g");
  assert.equal(assets.safeName("CON"), "_CON");
});

test("reviews.md points at the saved files, or at Amazon for anything not saved", () => {
  const t = addOne(core.addAmazon, mediaData(), "amza_B0TEST0001");
  const md = assets.assetsMarkdown(t, new Map([["https://m.media-amazon.com/images/I/c.jpg", "photos/4star_R3_1.jpg"]]), "2026-12-07");
  assert.match(md, /^# Hydrating Face Cream 50ml\n/);
  assert.match(md, /\*\*4 reviews · 3 photos · 2 videos\*\* · grabbed 2026-12-07/);
  assert.match(md, /!\[★★★★☆ Review title 3 \(Buyer 3\)\]\(photos\/4star_R3_1\.jpg\)/);
  assert.match(md, /\(https:\/\/m\.media-amazon\.com\/images\/I\/a\.jpg\)/);
  assert.ok(md.indexOf("### ★★★★☆ 4 stars (1)") < md.indexOf("### ★☆☆☆☆ 1 star (1)"));
  assert.match(md, /Buyer 0 · 2025-03-03 · Australia · Verified purchase · Size: 50ml\* · 📷 2 · 🎥 1/);
});

test("the Notion page: gallery rows of three, videos, star-level toggles, text split under Notion's limits", () => {
  const t = addOne(core.addAmazon, mediaData(), "amza_B0TEST0001");
  const page = assets.notionPage(t, new Map([["https://m.media-amazon.com/images/I/a.jpg", "up-1"]]), "2026-12-07");
  assert.equal(page.title, "Hydrating Face Cream 50ml");
  assert.deepEqual(page.cover, { type: "external", external: { url: "https://m.media-amazon.com/images/I/main.jpg" } });
  const types = page.children.map(b => b.type);
  assert.deepEqual(types.slice(0, 5), ["callout", "paragraph", "table_of_contents", "heading_1", "column_list"]);
  const row = page.children[4];
  assert.equal(row.children.length, 3);
  assert.deepEqual(row.children[1].children[0].image, { type: "file_upload", file_upload: { id: "up-1" }, caption: row.children[1].children[0].image.caption });
  const vids = page.children.filter(b => b.type === "video" || (b.type === "paragraph" && /Video:/.test(JSON.stringify(b))));
  assert.equal(vids.length, 2, "the .mp4 is a video block, the stream a link");
  const toggles = page.children.filter(b => b.type === "heading_2");
  assert.deepEqual(toggles.map(b => b.heading_2.rich_text[0].text.content), ["★★★★☆ 4 stars (1)", "★★★☆☆ 3 stars (1)", "★★☆☆☆ 2 stars (1)", "★☆☆☆☆ 1 star (1)"]);
  assert.ok(toggles.every(b => b.heading_2.is_toggleable && b.children.length === 3));
  const quote = toggles[1].children[2].quote.rich_text;
  assert.deepEqual(quote.map(r => r.text.content.length), [2000, 2000, 500]);
  const chunks = assets.notionChunks(page.children);
  assert.equal(chunks.length, 1);
  assert.ok(chunks[0].blocks.every(b => b.type === "column_list" || !b.children), "only column lists keep their children");
  assert.deepEqual(chunks[0].later.map(l => l.length).filter(Boolean), [3, 3, 3, 3]);
});

test("notionChunks keeps requests within Notion's limits", () => {
  const blocks = Array.from({ length: 250 }, (_, i) => ({ object: "block", type: "paragraph", paragraph: { rich_text: assets.richText("x" + i) } }));
  const chunks = assets.notionChunks(blocks);
  assert.deepEqual(chunks.map(c => c.blocks.length), [100, 100, 50]);
});

test("notionId reads a page link or ID; parseM3u8 picks the best stream and its pieces", () => {
  assert.equal(assets.notionId("https://www.notion.so/team/My-Page-1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d?pvs=4"), "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d");
  assert.equal(assets.notionId("1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d"), "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d");
  assert.equal(assets.notionId("nothing here"), "");
  const master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nlow/index.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2400000\nhigh/index.m3u8\n";
  assert.deepEqual(assets.parseM3u8(master, "https://cdn.example/v/master.m3u8"), { variant: "https://cdn.example/v/high/index.m3u8" });
  const media = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\nseg1.m4s\n#EXTINF:4,\nseg2.m4s\n#EXT-X-ENDLIST\n';
  assert.deepEqual(assets.parseM3u8(media, "https://cdn.example/v/high/index.m3u8"),
    { init: "https://cdn.example/v/high/init.mp4", segments: ["https://cdn.example/v/high/seg1.m4s", "https://cdn.example/v/high/seg2.m4s"], encrypted: false });
  assert.equal(assets.parseM3u8('#EXT-X-KEY:METHOD=AES-128,URI="k"\na.ts', "https://x/").encrypted, true);
});

test("the HTML for pasting into Notion escapes review text", () => {
  const d = mediaData();
  d.reviews[1].text = "<script>alert(1)</script> & more";
  const html = assets.assetsHtml([addOne(core.addAmazon, d, "amza_B0TEST0001")], "2026-12-07");
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; more/);
  assert.match(html, /<img src="https:\/\/m\.media-amazon\.com\/images\/I\/a\.jpg"/);
});

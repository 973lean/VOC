// Tests for the parked Prepare for AI feature. Run: node --test parked/prepare-for-ai/prepare.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../../extension/lib/core.js");
const prep = require("./prepare.js");
const engines = require("../../extension/lib/engines.js");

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

// ---------- Prepare for AI ----------

const mixedRows = () => [
  ...unified("reddit", core.addThread(new Map(), redditPage())),
  ...unified("amazon", addOne(core.addAmazon, amazonData(10), "amz_B0TEST0001")),
  ...unified("tiktok", addOne(core.addTikTok, tiktokData(), "tt_7300000000000000001")),
  ...unified("trustpilot", addOne(core.addTrustpilot, trustpilotData(), "tp_example.com")),
];

test("prepare filters bots, emoji-only, duplicates and owner replies, and numbers items by source", () => {
  const r = prep.prepare(mixedRows(), {});
  const text = r.parts[0];
  assert.equal(r.parts.length, 1);
  assert.ok(text.startsWith("You are a customer-research analyst"));
  assert.ok(!text.includes("AutoModerator") && !text.includes("Please read the subreddit rules"));
  assert.ok(!text.includes("😂😂"));
  assert.equal(r.removed.lowSignal, 2);
  assert.equal(r.removed.duplicates, 1);
  assert.match(text, /×2 — CeraVe cream changed my life/);
  assert.ok(!text.includes("Yes! It is fragrance free"), "creator replies are off by default");
  assert.ok(!text.includes("Sorry Kim"), "company replies are off by default");
  assert.ok(!text.includes("(caption)"), "captions are off by default");
  assert.match(text, /## \[S1\] Reddit · r\/skincare · "Best moisturiser for dry skin\?"/);
  assert.match(text, /S1\.1 \(post\) \+100 2023-11-14 — I have very dry skin/);
  assert.match(text, /^ {2}↳ S1\.3 \+5 /m);
  assert.match(text, /S2\.\d+ ★1 \+\d+ 2025-03-03 \[Size: 50ml\] — Review title \d+\. This cream broke me out/);
  assert.equal(r.sources.length, 4);
  assert.ok(r.totalTokens < r.budget);
});

test("prepare: a reply whose comment was filtered out quotes the start of that comment", () => {
  const r = prep.prepare(mixedRows(), { none: "cerave" });
  assert.match(r.parts[0], /↳ S1\.\d+ \+5 2023-11-14 \(re: "CeraVe cream changed my life honestly, no more flakes at all"\) — Same here/);
});

test("prepare: ratings, keywords, dates and includes", () => {
  const rows = mixedRows();
  const low = prep.prepare(rows, { ratings: [1, 2], unrated: false });
  assert.ok(low.kept.every(it => it.rating === 1 || it.rating === 2 || it.subject));
  const kw = prep.prepare(rows, { any: "eczema, vanicream", none: "" });
  assert.deepEqual(kw.kept.map(it => it.text), ["Does it work on eczema though? Asking for my kid"]);
  const dated = prep.prepare(rows, { from: "2025-01-01", to: "2025-01-31" });
  assert.ok(dated.kept.every(it => !/^\d{4}/.test(it.time) || it.time.slice(0, 7) === "2025-01"));
  const owners = prep.prepare(rows, { include: { owner: true, captions: true } });
  assert.match(owners.parts[0], /\(owner reply\).*Sorry Kim/);
  assert.match(owners.parts[0], /\(caption\).*Our new cream/);
});

test("prepare fits big data into the budget, keeping every star rating in a balanced sample", () => {
  const rows = unified("amazon", addOne(core.addAmazon, amazonData(4000), "amz_B0TEST0001"));
  const r = prep.prepare(rows, { budget: "paste", overflow: "balanced" });
  assert.ok(r.totalTokens <= r.budget, `${r.totalTokens} > ${r.budget}`);
  assert.ok(r.removed.budget > 3000);
  for (const s of ["1", "2", "3", "4", "5"]) assert.ok(r.breakdown.amazon.ratings[s] > 20, `rating ${s}: ${r.breakdown.amazon.ratings[s]}`);
  assert.match(r.parts[0], /left out to fit about 25,000 tokens/);
  const best = prep.prepare(rows, { budget: "paste", overflow: "best" });
  assert.ok(best.totalTokens <= best.budget);
});

test("prepare split mode makes parts that each fit, instructions first and the ask last", () => {
  const rows = unified("amazon", addOne(core.addAmazon, amazonData(4000), "amz_B0TEST0001"));
  const r = prep.prepare(rows, { budget: "paste", overflow: "split" });
  assert.ok(r.parts.length > 3);
  r.tokens.forEach((t, i) => assert.ok(t <= r.budget, `part ${i + 1}: ${t}`));
  assert.match(r.parts[0], new RegExp(`^I'm going to send you a dataset in ${r.parts.length} parts`));
  assert.match(r.parts[1], /^Part 2 of \d+ of the dataset/);
  assert.match(r.parts[1], /\(continued\)/);
  assert.match(r.parts.at(-1), /That was the last part/);
  assert.equal(r.removed.budget, 0);
  assert.equal(r.parts.join("\n").match(/^S1\.\d+ /gm).length, r.kept.length);
});

test("parseCsv handles quotes, line breaks in cells and a BOM", () => {
  assert.deepEqual(prep.parseCsv('﻿a,b\r\n"x, ""y""","line1\r\nline2"\r\n'), [["a", "b"], ['x, "y"', "line1\r\nline2"]]);
});

test("rowsFromCsv reads this tool's Lean CSVs back exactly", () => {
  for (const [platform, t] of [
    ["tiktok", addOne(core.addTikTok, tiktokData(), "tt_7300000000000000001")],
    ["trustpilot", addOne(core.addTrustpilot, trustpilotData(), "tp_example.com")],
    ["reddit", core.addThread(new Map(), redditPage())],
  ]) {
    const csv = core.toCsv(core.buildRows(platform, t, "lean"), core.COLUMN_SETS[platform].lean);
    const back = prep.rowsFromCsv(csv, platform + "_2025-01-01.csv");
    assert.equal(back.kind, platform);
    const str = rows => rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? "")])));
    assert.deepEqual(back.rows, str(unified(platform, t)));
  }
  const combined = core.toCsv(mixedRows(), core.UNIFIED_COLUMNS);
  assert.equal(prep.rowsFromCsv(combined).kind, "combined");
});

test("rowsFromCsv makes a best guess for Wide and foreign CSVs", () => {
  const t = addOne(core.addAmazon, amazonData(3), "amz_B0TEST0001");
  const wide = prep.rowsFromCsv(core.toCsv(core.buildRows("amazon", t, "wide", true), core.COLUMN_SETS.amazon.wide), "amazon_wide.csv");
  assert.equal(wide.kind, "generic");
  assert.equal(wide.rows[0].Platform, "amazon");
  assert.equal(wide.rows[0].Rating, "1");
  assert.match(wide.rows[0].Text, /broke me out/);
  const rd = core.addThread(new Map(), redditPage());
  const rw = prep.rowsFromCsv(core.toCsv(core.buildRows("reddit", rd, "wide", true), core.COLUMN_SETS.reddit.wide), "x.csv");
  assert.equal(rw.rows.find(r => r.Text.startsWith("Same here")).Type, "reply");
  const foreign = prep.rowsFromCsv("Name,Stars,Review Body,Date\nAnn,2,\"Too greasy for my skin type, returned it\",2024-05-01\n", "export.csv");
  assert.equal(foreign.rows.length, 1);
  assert.throws(() => prep.rowsFromCsv("a,b\n1,2\n", "nums.csv"), /no text column/);
});

test("lowSignal and wordCount", () => {
  const it = (author, text) => ({ author, text });
  assert.ok(prep.lowSignal(it("x", "@someone @other")));
  assert.ok(prep.lowSignal(it("x", "https://example.com/a")));
  assert.ok(prep.lowSignal(it("[deleted]", "whatever text here")));
  assert.ok(!prep.lowSignal(it("x", "ok so this works")));
  assert.equal(prep.wordCount("It's great, really!"), 3);
  assert.equal(prep.wordCount("这个面霜很好"), 6);
});

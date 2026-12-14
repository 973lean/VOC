// The end-to-end run shared by the extension test (run.js) and the desktop app test (desktop.js): paste a mixed list of
// links, use the platform tabs, Grab all, sign in to Amazon when it asks and Resume, then check the counts, the data
// and the CSV downloads. The caller passes how to open the app page in its world (t.open, t.goto, t.storage...).
const fs = require("fs"), path = require("path"), { execSync } = require("child_process");
const core = require("../../extension/lib/core.js");

const sleep = ms => new Promise(r => setTimeout(r, ms));

// RFC 4180 CSV, enough to read back the downloads.
function parseCsv(text) {
  text = text.replace(/^﻿/, "");
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function cert(out) {
  const dir = path.join(out, "cert");
  fs.mkdirSync(dir, { recursive: true });
  const key = path.join(dir, "key.pem"), crt = path.join(dir, "cert.pem");
  if (!fs.existsSync(crt)) execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout "${key}" -out "${crt}" -days 30 -subj "/CN=mock"`, { stdio: "ignore" });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
}

const LINKS = [
  "https://www.reddit.com/r/test/comments/abc123/x/",
  "https://www.reddit.com/r/test/s/SHARE1",
  "https://www.youtube.com/watch?v=AAAAAAAAAAA",
  "https://youtu.be/noComments1",
  "https://www.amazon.com.au/Hydrating-Cream/dp/B0TEST0001/ref=sr_1_1",
  "https://www.amazon.com.au/dp/B0TEST0002",
  "https://amzn.to/abc3",
  "https://www.amazon.com.au/dp/B0SIGNIN01",
  "https://www.tiktok.com/@brand/video/7300000000000000001",
  "https://www.tiktok.com/@creator/video/7300000000000000002",
  "https://www.trustpilot.com/review/example.com",
  "https://uk.trustpilot.com/review/cards.com",
];
const EXPECT = {
  abc123: 157, def456: 2, AAAAAAAAAAA: 140, noComments1: 0,
  B0TEST0001: 167, B0TEST0002: 40, B0TEST0003: 55, B0SIGNIN01: 15,
  "7300000000000000001": 156, "7300000000000000002": 60, "example.com": 85, "cards.com": 15,
};

const paste = (page, text) => page.evaluate(t => {
  const dt = new DataTransfer();
  dt.setData("text", t);
  document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
}, text);
const tab = async (page, mode) => { await page.click(`.tab[data-mode="${mode}"]`); await sleep(400); };
const text = (page, sel) => page.$eval(sel, e => e.textContent);
const shown = (page, sel) => page.$eval(sel, e => !!(e.offsetWidth || e.offsetHeight));

// t: { browser, check, OUT, dl, mocks, open(hash) -> page, storage(page, keys), reopen?(page) -> page, signinPages() }
async function flow(t) {
  const { check, OUT, dl, mocks } = t;
  let app = await t.open("");
  // Fast settings for the test: no pauses between items, two worker windows at once.
  await app.evaluate(() => chrome.storage.local.set({ options: { ...DEFAULT_OPTIONS, pauseMin: 0, pauseMax: 0, tabs: 2 } }));
  await sleep(300);
  await app.screenshot({ path: path.join(OUT, `${t.name}-home-empty.png`) });

  // Paste a mixed list on Home: every link is filed under its platform.
  await paste(app, LINKS.join("\n"));
  await sleep(700);
  let status = await text(app, "#status");
  check(await app.evaluate(() => document.body.dataset.mode) === "all", "Home is the first tab");
  check(status === "12 links added (2 Reddit, 2 YouTube, 4 Amazon, 2 TikTok, 2 Trustpilot)", `adding links: "${status}"`);
  const nums = await app.$$eval("[data-num]", l => l.map(e => e.dataset.num + "=" + e.textContent).join(" "));
  check(nums === "reddit=2 youtube=2 amazon=4 tiktok=2 trustpilot=2", `Home cards count each platform's links: ${nums}`);
  check(await text(app, '[data-cap="amazon"]') === "100 per star", "the Amazon card shows how many reviews it takes");

  // Reddit threads show their comment count before they're grabbed.
  await tab(app, "reddit");
  await sleep(800);
  const rowText = await app.evaluate(() => [...document.querySelectorAll("#list li")].map(li => li.textContent));
  check(rowText.some(r => /Which face cream actually works for dry skin\?~157 comments · waiting/.test(r)), "a waiting Reddit thread shows its title and ~157 comments before grabbing");
  check(await text(app, "#redditTotal") === "~157 comments", "the Reddit tab shows the total");

  // A platform's tab shows only that platform, and its review limit right under the paste bar.
  await tab(app, "amazon");
  check((await app.$$("#list li[data-s]")).length === 4, "the Amazon tab lists only the 4 Amazon links");
  check(await shown(app, '.limit[data-for="amazon"]') && !(await shown(app, '.limit[data-for="trustpilot"]')), "the Amazon tab shows its reviews-per-star setting, and only that");
  await app.click('.limit[data-for="amazon"] input[data-opt="amazon.per"]', { clickCount: 3 });
  await app.type('.limit[data-for="amazon"] input[data-opt="amazon.per"]', "60");
  await sleep(300);
  check((await t.storage(app, "options")).options.amazon.per === 60, "changing reviews per star on the tab saves it");
  await app.click('.limit[data-for="amazon"] input[data-opt="amazon.per"]', { clickCount: 3 });
  await app.type('.limit[data-for="amazon"] input[data-opt="amazon.per"]', "100");
  await app.type("#bar", "https://www.amazon.com.au/dp/B0TEST0002 https://www.reddit.com/r/test/comments/zzz999/q/");
  await app.keyboard.press("Enter");
  await sleep(500);
  status = await text(app, "#status");
  check(status === "0 links added, 1 duplicate skipped · 1 to Reddit", `duplicate skipped, other platform filed: "${status}"`);
  await app.evaluate(() => chrome.runtime.sendMessage({ cmd: "remove", key: "zzz999" }));
  await app.screenshot({ path: path.join(OUT, `${t.name}-amazon.png`) });

  // Start Amazon from its own tab, then everything else from Home; they run side by side.
  console.log("Grabbing…");
  const t0 = Date.now();
  await app.click("#grab");
  await sleep(500);
  await tab(app, "all");
  check(/^Grab all \(8\)$/.test(await text(app, "#grab")), "Home offers to start the 8 links not already grabbing");
  await app.click("#grab");
  await sleep(1500);
  const live = await app.$$eval(".tab .live.on", l => l.length);
  check(live >= 3, `the tabs show platforms grabbing at once: ${live}`);
  await app.screenshot({ path: path.join(OUT, `${t.name}-grabbing.png`) });
  if (t.reopen) {
    app = await t.reopen(app);
    check((await t.storage(app, "run")).run.platforms.length > 0, "the runs carry on after the page is closed");
  }

  let resumed = false;
  for (;;) {
    const { run, jobs } = await t.storage(app, ["run", "jobs"]);
    if (run.login.amazon && !resumed) {
      check(/sign in/.test(run.messages.amazon), `Amazon waits for a sign-in: "${run.messages.amazon}"`);
      await sleep(500);
      check(await text(app, '[data-saved="amazon"]') === "Sign in", "the Amazon card says Sign in");
      await tab(app, "amazon");
      check(!(await app.$eval("#banner", e => e.hidden)), "the sign-in banner shows on the Amazon tab");
      await app.screenshot({ path: path.join(OUT, `${t.name}-paused.png`) });
      await app.click("#bannerLogin");
      const signin = await t.browser.waitForTarget(x => /amazon\.com\.au\/(product-reviews\/B0SIGNIN01|ap\/signin)/.test(x.url()), { timeout: 10000 }).catch(() => null);
      check(!!signin, "Sign in opens Amazon in a window of its own");
      if (signin) await (await signin.page()).close();
      mocks.state.amazonLoggedIn = true;
      resumed = true;
      await app.click("#bannerResume");
    }
    if (!run.platforms.length && !Object.keys(run.login).length && Date.now() - t0 > 5000) break;
    if (Date.now() - t0 > 3 * 60000) { check(false, "timed out"); console.log(JSON.stringify(jobs.filter(j => j.status !== "done"), null, 1), JSON.stringify(run)); break; }
    await sleep(1000);
  }
  console.log(`Run finished in ${Math.round((Date.now() - t0) / 1000)} s`);
  await sleep(1500);
  const leftover = await t.sitePages();
  check(!leftover.length, `worker windows closed when grabbing finished${leftover.length ? `: ${leftover.join(", ")}` : ""}`);
  check(resumed, "the run paused for the Amazon sign-in and resumed");

  const { jobs, run } = await t.storage(app, ["jobs", "run"]);
  console.log("   " + core.PLATFORMS.map(p => `${p}: ${run.messages[p]}`).join(" | "));
  check(core.PLATFORMS.every(p => /^Finished: \d+ done\.$/.test(run.messages[p] || "")), "each platform reports its own finish");
  const byLabel = Object.fromEntries(jobs.map(j => [j.id || j.raw, j]));
  for (const [id, n] of Object.entries(EXPECT)) {
    const j = byLabel[id];
    check(j && j.status === "done" && j.items === n, `${id}: ${j ? `${j.status}, ${j.items} items (want ${n})${j.note ? `, note "${j.note}"` : ""}${j.error ? `, error "${j.error}"` : ""}` : "missing"}`);
  }
  check(jobs.length === 12, `12 jobs (short and share links resolved in place): ${jobs.length}`);
  check(/5★ 100 · 4★ 25 · 3★ 12 · 2★ 0 · 1★ 30/.test(byLabel.B0TEST0001?.note || ""), `Amazon per-star breakdown: "${byLabel.B0TEST0001?.note}"`);
  check(/5★ 25 · 4★ 15 · 3★ 5 · 2★ 5 · 1★ 5/.test(byLabel.B0TEST0003?.note || ""), `Amazon new reviews page per-star breakdown: "${byLabel.B0TEST0003?.note}"`);
  check(mocks.state.hits["amazon:arp-ajax"] >= 2, "the new reviews page was paged through its JSON endpoint");
  check(/filter ignored/.test(byLabel.B0TEST0002?.note || "") === false, `Amazon dropdown fallback applied the filter: "${byLabel.B0TEST0002?.note}"`);
  check(/read by scrolling/.test(byLabel["7300000000000000002"]?.note || "") && !/without dates/.test(byLabel["7300000000000000002"]?.note || ""), `TikTok scroll fallback kept dates: "${byLabel["7300000000000000002"]?.note}"`);
  check(byLabel.noComments1?.note === "comments off", `YouTube comments off noted: "${byLabel.noComments1?.note}"`);

  // Data spot checks.
  const data = await t.storage(app);
  const tt2 = core.unpackThread(data["d:tt_7300000000000000002"]);
  check([...tt2.comments.values()].every(c => c.time), "every TikTok comment from the scroll fallback has a date");
  const amz2 = core.unpackThread(data["d:amz_B0TEST0002"]);
  check([...amz2.reviews.values()].filter(r => r.rating === 1).length === 8, "dropdown-filtered Amazon list has 8 one-star reviews");
  const amz3 = [...core.unpackThread(data["d:amz_B0TEST0003"]).reviews.values()];
  const r3 = amz3.find(r => r.id === "R035N001"), r4 = amz3.find(r => r.id === "R034N012");
  check(r3 && r3.author === "Shopper 5-1" && r3.rating === 5 && r3.text === "New page review 5-1.\nSecond line." && r3.verified === false && r3.helpful === 1 &&
    r3.variant === "Size: 4.8g" && r3.images[0] === "https://m.media-amazon.com/images/I/R035N001.jpg" && r3.link === "https://www.amazon.com.au/portal/customer-reviews/srp/-/R035N001",
    `new reviews page review read from JSON: ${JSON.stringify(r3)}`);
  check(r4 && r4.author === "Shopper 4-12" && r4.rating === 4 && r4.text === "New page review 4-12.\nSecond line." && r4.verified === true && r4.title === "New title 4-12",
    `new reviews page review read by clicking Load more: ${JSON.stringify(r4)}`);
  const rd = core.unpackThread(data["d:t3_abc123"]);
  check(rd.comments.has("t1_c3c") && rd.comments.has("t1_h149") && core.openGaps(rd).missing === 0, "Reddit hidden comments and continue-thread loaded, none missing");
  check(!("extra_field" in rd.comments.get("t1_c1")), "Reddit data is trimmed to the fields the CSV uses");

  // Downloads: a platform's tab saves its CSV under the name typed in the dock; Home uses the name as a prefix and
  // saves one CSV per platform.
  await app.click("#fileName");
  await app.type("#fileName", "Face creams: Oct/Nov.csv");
  await sleep(500);
  await app.screenshot({ path: path.join(OUT, `${t.name}-amazon-done.png`) });
  check(await text(app, "#summary") === "4 products · 281 rows", `Amazon tab download summary: "${await text(app, "#summary")}"`);
  check(await text(app, "#download") === "Download", "one CSV on a platform's tab");
  check(await app.evaluate(() => document.querySelectorAll("#list li[data-s]").length) === 4, "typing a name doesn't add links");
  await app.click("#download");
  const named = path.join(dl, "Face creams- Oct-Nov.csv");
  for (let i = 0; i < 40 && !fs.existsSync(named); i++) await sleep(250);
  check(fs.existsSync(named) && parseCsv(fs.readFileSync(named, "utf8")).length - 1 === 281, `the Amazon CSV is saved under the typed name: ${fs.readdirSync(dl).join(", ")}`);
  await app.reload();
  await sleep(1000);
  check(await app.$eval("#fileName", e => e.value) === "Face creams: Oct/Nov.csv", "the typed name is remembered for that tab");

  await tab(app, "all");
  await sleep(800);
  check(await app.$eval("#fileName", e => e.value) === "", "Home keeps its own name");
  await app.click("#fileName");
  await app.type("#fileName", "skincare");
  await sleep(300);
  await app.screenshot({ path: path.join(OUT, `${t.name}-home-done.png`) });
  check(await text(app, "#download") === "Download 5 CSVs" && await text(app, "#summary") === "928 rows", `Home downloads 5 CSVs: "${await text(app, "#download")}", "${await text(app, "#summary")}"`);
  await app.click("#download");
  for (let i = 0; i < 40 && fs.readdirSync(dl).filter(f => f.startsWith("skincare_")).length < 5; i++) await sleep(250);
  await sleep(500);
  for (const p of core.PLATFORMS) {
    const name = `skincare_${p}.csv`;
    if (!fs.existsSync(path.join(dl, name))) { check(false, `${name} downloaded`); continue; }
    const table = parseCsv(fs.readFileSync(path.join(dl, name), "utf8"));
    const want = Object.entries(EXPECT).filter(([id]) => byLabel[id]?.platform === p).reduce((a, [, n]) => a + n, 0);
    check(table[0].join() === core.COLUMN_SETS[p].lean.join() && table.length - 1 >= want, `${name}: Lean header matches the original tool, ${table.length - 1} rows for ${want} items`);
  }
  check(fs.readdirSync(dl).filter(f => f.startsWith("skincare_")).length === 5, "5 separate CSVs, one per platform, named with the prefix");

  // Settings sheet.
  await app.click("#settingsBtn");
  await sleep(300);
  check(await app.$eval("#settings", d => d.open), "the settings sheet opens");
  await app.screenshot({ path: path.join(OUT, `${t.name}-settings.png`) });
  // Any number is accepted, and × closes the sheet (it used to be blocked by the browser's step checks).
  await app.click('[data-opt="reddit.moreMax"]', { clickCount: 3 });
  await app.type('[data-opt="reddit.moreMax"]', "60");
  await app.click('#settings button[value="close"]');
  await sleep(200);
  check(!(await app.$eval("#settings", d => d.open)), "× closes Settings after typing 60 in Extra requests");
  await app.click("#settingsBtn");
  await app.keyboard.down("Control"); await app.keyboard.press("k"); await app.keyboard.up("Control");
  await sleep(200);
  check(await app.$eval('[data-pane="notes"]', e => !e.hidden) && await app.$eval("#capture", e => e.hidden), "Ctrl+K inside Settings goes to Notes");
  await app.keyboard.press("Escape");
  await sleep(200);

  // Notes: typing anywhere, or Ctrl+K, opens the capture box; Enter keeps the line.
  await app.click("h1");
  await app.keyboard.type("Try a dark map");
  await sleep(150);
  check(!(await app.$eval("#capture", e => e.hidden)), "typing anywhere opens the note box");
  await app.screenshot({ path: path.join(OUT, `${t.name}-capture.png`) });
  await app.keyboard.press("Enter");
  await app.keyboard.down("Control"); await app.keyboard.press("k"); await app.keyboard.up("Control");
  await app.keyboard.type("Second idea");
  await app.keyboard.press("Enter");
  await sleep(300);
  let { notes } = await t.storage(app, "notes");
  check(notes && notes.map(n => n.text).join("|") === "Try a dark map|Second idea", `notes are kept: ${JSON.stringify(notes && notes.map(n => n.text))}`);
  await app.click("#settingsBtn");
  await app.click('[data-sheet="notes"]');
  await sleep(200);
  check(await app.$$eval("#notes li", l => l.length) === 2 && await text(app, "#notesCount") === "2", "Settings → Notes lists them");
  await app.screenshot({ path: path.join(OUT, `${t.name}-notes.png`) });
  await app.evaluate(() => { window.open = u => { window.__opened = u; }; });
  await app.click("#sendNotes");
  await sleep(200);
  const opened = await app.evaluate(() => window.__opened || "");
  check(opened.startsWith("https://github.com/973lean/VOC/issues/new?") && decodeURIComponent(opened).includes("- Try a dark map\n- Second idea"), `Send opens a GitHub issue with the notes: ${opened.slice(0, 80)}`);
  ({ notes } = await t.storage(app, "notes"));
  check(notes.every(n => n.sent) && await text(app, "#notesCount") === "", "sent notes are marked sent");
  await app.click('[data-sheet="changes"]');
  await sleep(400);
  check(await app.$$eval(".change", l => l.length) >= 2, "Settings → Changes lists the changes");
  await app.screenshot({ path: path.join(OUT, `${t.name}-changes.png`) });
  await app.keyboard.press("Escape");
  await sleep(200);

  // Menus: the page's ⋯, and right-click on a row. Rows update in place.
  await tab(app, "amazon");
  await app.evaluate(() => { document.querySelector("#list li").__kept = 1; });
  await app.evaluate(async () => chrome.storage.local.set({ jobs: (await chrome.storage.local.get("jobs")).jobs }));
  await sleep(400);
  check(await app.evaluate(() => document.querySelector("#list li").__kept === 1), "an unchanged row isn't rebuilt when the list updates");
  await app.click("#list li .title", { button: "right" });
  await sleep(150);
  const rowMenu = await app.$$eval("#menu button", l => l.map(b => b.textContent).join(", "));
  check(rowMenu === "Open page, Copy link, Grab again, Remove", `right-click a row: ${rowMenu}`);
  await app.screenshot({ path: path.join(OUT, `${t.name}-menu.png`) });
  await app.keyboard.press("Escape");
  check(await app.$eval("#menu", m => m.hidden), "Escape closes the menu");
  await app.click("#more");
  await sleep(150);
  const pageMenu = await app.$$eval("#menu button", l => l.map(b => b.textContent).join(", "));
  check(pageMenu === "Clear Amazon", `the page's ⋯ menu: ${pageMenu}`);
  await app.keyboard.press("Escape");
  return app;
}

module.exports = { flow, parseCsv, cert, sleep, tab, text, LINKS, EXPECT };

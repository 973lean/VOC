// End-to-end test: loads the unpacked extension into Chrome for Testing, points the five sites at local mocks, pastes a
// mixed list of links, clicks Grab all and checks what comes out (counts, the sign-in pause and Resume, downloads, the
// Prepare for AI page). Run: npm run test:e2e   (add --headed to watch)
const fs = require("fs"), os = require("os"), path = require("path"), https = require("https"), { execSync } = require("child_process");
const puppeteer = require("puppeteer");
const mocks = require("./mocks.js");
const core = require("../../extension/lib/core.js");

const EXT = path.resolve(__dirname, "../../extension");
const OUT = path.join(__dirname, "out");
const headed = process.argv.includes("--headed");
const failures = [];
const check = (ok, what) => { console.log(`${ok ? "  ok  " : "  FAIL"} ${what}`); if (!ok) failures.push(what); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// RFC 4180 CSV, enough to read back the downloads.
function parseCsv(text) {
  text = text.replace(/^\uFEFF/, "");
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

function cert() {
  const dir = path.join(OUT, "cert");
  fs.mkdirSync(dir, { recursive: true });
  const key = path.join(dir, "key.pem"), crt = path.join(dir, "cert.pem");
  if (!fs.existsSync(crt)) execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout "${key}" -out "${crt}" -days 30 -subj "/CN=mock"`, { stdio: "ignore" });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
}

(async () => {
  fs.rmSync(path.join(OUT, "downloads"), { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, "downloads"), { recursive: true });
  const server = https.createServer(cert(), mocks.handler);
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const rules = mocks.HOSTS.map(h => `MAP ${h} 127.0.0.1:${port}`).join(", ");

  // Downloads go straight to out/downloads under the names the extension gives them.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ctc-e2e-"));
  fs.mkdirSync(path.join(profile, "Default"), { recursive: true });
  fs.writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify({ download: { default_directory: path.join(OUT, "downloads"), prompt_for_download: false } }));
  const browser = await puppeteer.launch({
    headless: !headed,
    userDataDir: profile,
    pipe: true,
    enableExtensions: [EXT],
    // The mocks are local, so no proxy. Chrome refuses to sandbox itself when run as root (containers, CI).
    args: [`--host-resolver-rules=${rules}`, "--ignore-certificate-errors", "--no-proxy-server", "--window-size=1280,1000", ...(process.getuid && process.getuid() === 0 ? ["--no-sandbox"] : [])],
  });
  const swTarget = await browser.waitForTarget(t => t.type() === "service_worker" && t.url().endsWith("background.js"), { timeout: 20000 });
  const extId = new URL(swTarget.url()).host;
  const sw = await swTarget.worker();
  sw.on("console", m => { if (m.type() === "error") console.log("   [service worker]", m.text()); });
  console.log("Extension loaded:", extId);


  const open = async file => {
    const page = await browser.newPage();
    await page.setViewport({ width: 900, height: 1100 });
    page.on("pageerror", e => { console.log("   [page error]", e.message); failures.push("page error: " + e.message); });
    await page.goto(`chrome-extension://${extId}/${file}`);
    return page;
  };
  const storage = (page, keys = null) => page.evaluate(k => chrome.storage.local.get(k), keys);

  let app = await open("app.html");
  // Fast settings for the test: no pauses between items, two worker windows at once.
  await app.evaluate(() => chrome.storage.local.set({ options: { ...DEFAULT_OPTIONS, pauseMin: 0, pauseMax: 0, tabs: 2 } }));

  const links = [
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
  // Paste a mixed list on the menu: every link is filed under its platform and the biggest group (Amazon) opens.
  const paste = (page, text) => page.evaluate(t => {
    const dt = new DataTransfer();
    dt.setData("text", t);
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
  await app.screenshot({ path: path.join(OUT, "menu.png"), fullPage: true });
  await paste(app, links.join("\n"));
  await sleep(700);
  let status = await app.$eval("#status", e => e.textContent);
  check(await app.evaluate(() => document.body.dataset.mode) === "all", "pasting on the menu opens Universal");
  check(status === "12 links added (2 Reddit, 2 YouTube, 4 Amazon, 2 TikTok, 2 Trustpilot).", `adding links: "${status}"`);
  check((await app.$$("#list li[data-s]")).length === 12 && (await app.$$("#list .group")).length === 5, "Universal lists all 12 links in 5 platform groups");
  check(await app.$eval('[data-stars="amazon"]', e => e.offsetParent !== null) && await app.$eval('[data-stars="trustpilot"]', e => e.offsetParent !== null), "Universal shows every platform's settings");
  await app.click("#settings summary");
  await sleep(300);
  await app.screenshot({ path: path.join(OUT, "universal.png"), fullPage: true });
  await app.click("#settings summary");

  // Reddit threads show their comment count before they're grabbed.
  await sleep(800);
  const rowText = await app.evaluate(() => [...document.querySelectorAll("#list li")].map(li => li.textContent));
  check(rowText.some(t => /Which face cream actually works for dry skin\?~157 comments · waiting/.test(t)), "a waiting Reddit thread shows its title and ~157 comments before grabbing");
  check((await app.$eval("#list .group[data-p=reddit] .ghead .count", e => e.textContent)) === "2 links · ~157 comments", "Universal's Reddit heading shows the total");
  check((await app.$eval("#redditCountText", e => e.textContent)) === "Reddit reports about 157 comments in 1 thread. 1 share link is counted once grabbed.", `the total before grabbing: "${await app.$eval("#redditCountText", e => e.textContent)}"`);

  // A single platform's page shows only that platform.
  await app.click("#back");
  await app.click('.choice[data-mode="amazon"]');
  await sleep(300);
  check((await app.$$("#list li[data-s]")).length === 4, "the Amazon page lists only the 4 Amazon links");
  await app.type("#bar", "https://www.amazon.com.au/dp/B0TEST0002 https://www.reddit.com/r/test/comments/zzz999/q/");
  await app.keyboard.press("Enter");
  await sleep(500);
  status = await app.$eval("#status", e => e.textContent);
  check(status === "0 links added, 1 duplicate skipped. 1 Reddit link went to Reddit.", `duplicate skipped, other platform filed: "${status}"`);
  await app.evaluate(() => chrome.runtime.sendMessage({ cmd: "remove", key: "zzz999" }));
  check(await app.$eval("#settingsTitle", e => e.textContent) === "Amazon settings", "settings are titled for the platform");
  check(await app.$eval('[data-stars="amazon"]', e => e.offsetParent !== null) && await app.$eval('[data-stars="trustpilot"]', e => e.offsetParent === null), "only Amazon's settings show");

  // Start Amazon from its own page, then everything else from Universal; they run side by side.
  console.log("Grabbing…");
  const t0 = Date.now();
  await app.click("#grab");
  await sleep(500);
  await app.click("#back");
  await app.click('.choice[data-mode="all"]');
  await sleep(500);
  check(/^Grab all \(8\)$/.test(await app.$eval("#grab", e => e.textContent)), "Universal offers to start the 8 links not already grabbing");
  await app.click("#grab");
  await app.click("#back");
  await sleep(1500);
  const live = await app.$$eval(".saved.live", l => l.length);
  check(live >= 3, `the menu shows platforms grabbing at once: ${live}`);
  // Closing the page mustn't stop the runs.
  await app.close();
  await sleep(4000);
  app = await open("app.html");
  check((await storage(app, "run")).run.platforms.length > 0, "the runs carry on after the page is closed");

  let resumed = false;
  for (;;) {
    const { run, jobs } = await storage(app, ["run", "jobs"]);
    if (run.login.amazon && !resumed) {
      check(/sign in/.test(run.messages.amazon), `Amazon waits for a sign-in: "${run.messages.amazon}"`);
      await app.goto(`chrome-extension://${extId}/app.html#amazon`);
      await sleep(800);
      check(!(await app.$eval("#banner", e => e.hidden)), "the login banner shows on the Amazon page");
      check(await app.$eval(`.choice[data-mode="amazon"] .saved`, e => e.textContent) === "Waiting for a login", "the menu says Amazon waits for a login");
      await app.screenshot({ path: path.join(OUT, "app-paused.png"), fullPage: true });
      const before = (await browser.pages()).length;
      await app.click("#bannerLogin");
      const signin = await browser.waitForTarget(t => /amazon\.com\.au\/(product-reviews\/B0SIGNIN01|ap\/signin)/.test(t.url()), { timeout: 10000 }).catch(() => null);
      check(!!signin && (await browser.pages()).length === before + 1, "Open sign-in page opens Amazon in a normal tab");
      if (signin) await (await signin.page()).close();
      mocks.state.amazonLoggedIn = true;
      resumed = true;
      await app.click("#bannerResume");
    }
    if (!run.platforms.length && !Object.keys(run.login).length && Date.now() - t0 > 5000) break;
    if (Date.now() - t0 > 3 * 60000) { failures.push("timed out"); console.log(JSON.stringify(jobs.filter(j => j.status !== "done"), null, 1), JSON.stringify(run)); break; }
    await sleep(1000);
  }
  console.log(`Run finished in ${Math.round((Date.now() - t0) / 1000)} s`);
  await sleep(1500);
  const leftover = (await browser.pages()).map(pg => pg.url()).filter(u => /worker\.html|^https:\/\/[^/]*(amazon|reddit|tiktok|trustpilot)/.test(u));
  check(!leftover.length, `worker windows closed when grabbing finished${leftover.length ? `: ${leftover.join(", ")}` : ""}`);
  check(resumed, "the run paused for the Amazon sign-in and resumed");

  const { jobs, run } = await storage(app, ["jobs", "run"]);
  console.log("   " + core.PLATFORMS.map(p => `${p}: ${run.messages[p]}`).join(" | "));
  check(core.PLATFORMS.every(p => /^Finished: \d+ done\.$/.test(run.messages[p] || "")), "each platform reports its own finish");
  const byLabel = Object.fromEntries(jobs.map(j => [j.id || j.raw, j]));
  const expect = {
    abc123: 157, def456: 2, AAAAAAAAAAA: 140, noComments1: 0,
    B0TEST0001: 167, B0TEST0002: 40, B0TEST0003: 25, B0SIGNIN01: 15,
    "7300000000000000001": 156, "7300000000000000002": 60, "example.com": 85, "cards.com": 15,
  };
  for (const [id, n] of Object.entries(expect)) {
    const j = byLabel[id];
    check(j && j.status === "done" && j.items === n, `${id}: ${j ? `${j.status}, ${j.items} items (want ${n})${j.note ? `, note "${j.note}"` : ""}${j.error ? `, error "${j.error}"` : ""}` : "missing"}`);
  }
  check(jobs.length === 12, `12 jobs (short and share links resolved in place): ${jobs.length}`);
  check(/5★ 100 · 4★ 25 · 3★ 12 · 2★ 0 · 1★ 30/.test(byLabel.B0TEST0001?.note || ""), `Amazon per-star breakdown: "${byLabel.B0TEST0001?.note}"`);
  check(/filter ignored/.test(byLabel.B0TEST0002?.note || "") === false, `Amazon dropdown fallback applied the filter: "${byLabel.B0TEST0002?.note}"`);
  check(/read by scrolling/.test(byLabel["7300000000000000002"]?.note || "") && !/without dates/.test(byLabel["7300000000000000002"]?.note || ""), `TikTok scroll fallback kept dates: "${byLabel["7300000000000000002"]?.note}"`);
  check(byLabel.noComments1?.note === "comments off", `YouTube comments off noted: "${byLabel.noComments1?.note}"`);
  check(mocks.state.hits["tiktok:list:direct"] > 0 && mocks.state.hits["tiktok:list:signed"] > 0, "TikTok used the direct feed and captured the page's own (signed) requests");

  // Data spot checks.
  const data = await storage(app);
  const tt2 = core.unpackThread(data["d:tt_7300000000000000002"]);
  check([...tt2.comments.values()].every(c => c.time), "every TikTok comment from the scroll fallback has a date");
  const amz2 = core.unpackThread(data["d:amz_B0TEST0002"]);
  check([...amz2.reviews.values()].filter(r => r.rating === 1).length === 8, "dropdown-filtered Amazon list has 8 one-star reviews");
  const rd = core.unpackThread(data["d:t3_abc123"]);
  check(rd.comments.has("t1_c3c") && rd.comments.has("t1_h149") && core.openGaps(rd).missing === 0, "Reddit hidden comments and continue-thread loaded, none missing");
  check(!("extra_field" in rd.comments.get("t1_c1")), "Reddit data is trimmed to the fields the CSV uses");

  // Downloads: a platform's page downloads its CSV under the name typed at the top; Universal uses the name as a
  // prefix and downloads one CSV per platform. The row count is on the button.
  const dl = path.join(OUT, "downloads");
  await app.goto(`chrome-extension://${extId}/app.html#amazon`);
  await sleep(1000);
  check(await app.$eval("#fileName", e => e.placeholder) === `amazon_${new Date().toISOString().slice(0, 10)}`, "the file name field shows the default name");
  await app.type("#fileName", "Face creams: Oct/Nov.csv");
  await app.click("#previewBox summary");
  await sleep(400);
  await app.screenshot({ path: path.join(OUT, "app-amazon-done.png"), fullPage: true });
  check(await app.$eval("#summary", e => e.textContent) === "4 products, 251 rows", "Amazon page download summary");
  check(await app.$eval("#download", e => e.textContent) === "Download CSV · 251 rows", "the button shows the row count");
  check(await app.evaluate(() => document.querySelectorAll("#list li[data-s]").length) === 4, "typing a name doesn't add links");
  await app.click("#download");
  const named = path.join(dl, "Face creams- Oct-Nov.csv");
  for (let i = 0; i < 40 && !fs.existsSync(named); i++) await sleep(250);
  check(fs.existsSync(named) && parseCsv(fs.readFileSync(named, "utf8")).length - 1 === 251, `the Amazon CSV is saved under the typed name: ${fs.readdirSync(dl).join(", ")}`);
  await app.reload();
  await sleep(800);
  check(await app.$eval("#fileName", e => e.value) === "Face creams: Oct/Nov.csv", "the typed name is remembered for that page");

  await app.goto(`chrome-extension://${extId}/app.html#all`);
  await sleep(1200);
  check(await app.$eval("#fileName", e => e.value) === "", "Universal keeps its own name");
  await app.type("#fileName", "skincare");
  await sleep(200);
  await app.screenshot({ path: path.join(OUT, "universal-done.png"), fullPage: true });
  check(await app.$eval("#download", e => e.textContent) === "Download 5 CSVs · 898 rows", "Universal downloads 5 CSVs, total rows on the button");
  await app.click("#download");
  for (let i = 0; i < 40 && fs.readdirSync(dl).filter(f => f.startsWith("skincare_")).length < 5; i++) await sleep(250);
  await sleep(500);
  for (const p of core.PLATFORMS) {
    const name = `skincare_${p}.csv`;
    if (!fs.existsSync(path.join(dl, name))) { check(false, `${name} downloaded`); continue; }
    const table = parseCsv(fs.readFileSync(path.join(dl, name), "utf8"));
    const want = Object.entries(expect).filter(([id]) => byLabel[id]?.platform === p).reduce((a, [, n]) => a + n, 0);
    check(table[0].join() === core.COLUMN_SETS[p].lean.join() && table.length - 1 >= want, `${name}: Lean header matches the original tool, ${table.length - 1} rows for ${want} items`);
  }
  check(fs.readdirSync(dl).filter(f => f.startsWith("skincare_")).length === 5, "5 separate CSVs, one per platform, named with the prefix");
  await app.goto(`chrome-extension://${extId}/app.html`);
  await sleep(600);
  await app.screenshot({ path: path.join(OUT, "menu-done.png"), fullPage: true });

  // Right-click menu. Chrome's own menu can't be clicked from a test, so the handler is called with what Chrome passes.
  const worker = await (await browser.waitForTarget(t => t.type() === "service_worker" && t.url().endsWith("background.js"))).worker();
  const search = await browser.newPage();
  await search.goto("https://www.reddit.com/search/?q=incontinence");
  const tabId = await app.evaluate(async () => (await chrome.tabs.query({ url: "https://www.reddit.com/search/*" }))[0].id);
  let menu = await worker.evaluate(id => onMenu({ menuItemId: "ctc-all", pageUrl: "https://www.reddit.com/search/?q=incontinence" }, { id }), tabId);
  check(JSON.stringify(menu.by) === '{"reddit":3}', `Add all on a Reddit search page adds the 3 threads only: ${JSON.stringify(menu)}`);
  let badge = await worker.evaluate(() => chrome.action.getBadgeText({}));
  check(badge === "+3", `the toolbar icon shows +3: "${badge}"`);
  menu = await worker.evaluate(() => onMenu({ menuItemId: "ctc-link", linkUrl: "https://www.reddit.com/r/olddogs/comments/ser002/slug/" }, {}));
  check(JSON.stringify(menu.dupes) === '{"reddit":1}' && !Object.keys(menu.by).length, "Add link skips a thread already in the list");
  menu = await worker.evaluate(() => onMenu({ menuItemId: "ctc-link", linkUrl: "https://www.amazon.com.au/dp/B0MENU0001" }, {}));
  check(JSON.stringify(menu.by) === '{"amazon":1}', "Add link files an Amazon link under Amazon");
  menu = await worker.evaluate(() => onMenu({ menuItemId: "ctc-link", linkUrl: "https://www.reddit.com/r/olddogs/" }, {}));
  check(!Object.keys(menu.by).length, "a subreddit link isn't added");
  await search.close();
  await app.goto(`chrome-extension://${extId}/app.html#reddit`);
  await sleep(600);
  await sleep(800);
  const added = await app.evaluate(() => [...document.querySelectorAll("#list li")].map(li => li.textContent));
  check(["Can anything be done for daily incontinence?~51 comments · waiting", "Sleep deprivation, a caregiver's take~46 comments · waiting", "Is it cruel to take his bed away?~168 comments · waiting"].every(t => added.some(a => a.startsWith(t))), "the added threads show on the Reddit page with their titles and comment counts");
  check((await app.$eval("#redditCountText", e => e.textContent)).startsWith("Reddit reports about 424 comments in 5 threads."), `the Reddit total counts grabbed and waiting threads: "${await app.$eval("#redditCountText", e => e.textContent)}"`);
  await app.screenshot({ path: path.join(OUT, "reddit-counts.png"), fullPage: true });

  // ---------- Amazon Assets Downloader ----------
  console.log("Amazon Assets…");
  await app.goto(`chrome-extension://${extId}/app.html`);
  await sleep(500);
  check(await app.$eval('.choice[data-mode="assets"] .name', e => e.textContent) === "Amazon Assets Downloader", "the menu has the Amazon Assets Downloader tab");
  await app.click('.choice[data-mode="assets"]');
  await sleep(500);
  check(await app.$eval("#heading", e => e.textContent) === "Amazon Assets Downloader", "the tab opens with its title");
  check(await app.$eval("#download", e => e.offsetParent === null) && await app.$eval("#assetsDownload", e => e.offsetParent !== null), "the tab shows downloads and Notion instead of the CSV");
  check(await app.$eval('[data-stars="assets"]', e => e.offsetParent !== null) && await app.$eval('[data-stars="amazon"]', e => e.offsetParent === null), "only the Assets settings show");
  check(await app.$eval("#fileNameLabel", e => e.textContent) === "Folder", "the name at the top is a folder");
  await app.type("#bar", "https://www.amazon.com.au/Glow-Serum/dp/B0MEDIA001/ref=sr_1_2 https://www.amazon.com.au/dp/B0TEST0001");
  await app.keyboard.press("Enter");
  await sleep(500);
  status = await app.$eval("#status", e => e.textContent);
  check(status === "2 links added.", `Amazon links pasted here go to Amazon Assets, even one already on the Amazon page: "${status}"`);
  const t1 = Date.now();
  await app.click("#grab");
  for (;;) {
    await sleep(1000);
    const { run } = await storage(app, "run");
    if (!run.platforms.includes("assets") && Date.now() - t1 > 3000) break;
    if (Date.now() - t1 > 3 * 60000) { failures.push("Assets timed out"); break; }
  }
  await sleep(1200);
  const aj = Object.fromEntries((await storage(app, "jobs")).jobs.filter(j => j.platform === "assets").map(j => [j.id, j]));
  const serum = aj.B0MEDIA001 || {};
  check(serum.status === "done" && serum.items === 11 && serum.photos === 22 && serum.videos === 6,
    `B0MEDIA001: ${serum.status}, ${serum.items} reviews, ${serum.photos} photos, ${serum.videos} videos (want 11, 22, 6)${serum.error ? `, "${serum.error}"` : ""}`);
  check(/^5★ 6 · 4★ 2 · 3★ 0 · 2★ 1 · 1★ 2 · 5★ newest \+0/.test(serum.note || ""), `per-star breakdown, newest pass found nothing new: "${serum.note}"`);
  check(mocks.state.hits["amazon:B0MEDIA001:media:recent"] > 0 && !mocks.state.hits["amazon:B0MEDIA001:all:helpful"], "it asked Amazon for media reviews only, most helpful and newest");
  check(aj.B0TEST0001?.status === "failed" && /No reviews with photos or videos/.test(aj.B0TEST0001.error), `a product without customer media fails clearly: "${aj.B0TEST0001?.error}"`);
  const serumData = core.unpackThread((await storage(app, "d:amza_B0MEDIA001"))["d:amza_B0MEDIA001"]);
  const r5 = serumData.reviews.get("R015X000");
  check(r5 && r5.images.join() === "https://m.media-amazon.com/images/I/IMGR015X000-1.jpg,https://m.media-amazon.com/images/I/IMGR015X000-2.jpg" && r5.videos.join() === "https://m.media-amazon.com/images/S/vse/R015X000.mp4",
    "photos are full size and the video address is read");
  check(serumData.reviews.get("R011X000")?.videos.join() === "https://m.media-amazon.com/images/S/vse/R011X000/master.m3u8", "a streamed video's playlist is read");
  check(!!(await storage(app, "d:amz_B0TEST0001"))["d:amz_B0TEST0001"], "the Amazon page's own grab of the same product is untouched");
  check((await app.$eval("#assetSummary", e => e.textContent)) === "1 product · 11 reviews · 22 photos · 6 videos", `the summary: "${await app.$eval("#assetSummary", e => e.textContent)}"`);
  check((await app.$$("#thumbs img")).length === 22, "a strip of the customer photos shows");
  check((await app.evaluate(() => [...document.querySelectorAll("#list li")].map(li => li.textContent).join("|"))).includes("11 reviews · 22 photos · 6 videos"), "the link shows its reviews, photos and videos");
  await app.screenshot({ path: path.join(OUT, "assets-grabbed.png"), fullPage: true });

  // Download everything: one folder per product under the typed folder name.
  await app.type("#fileName", "serum assets");
  await app.click("#assetsDownload");
  for (let i = 0; i < 120; i++) { await sleep(500); if (/^Saved/.test(await app.$eval("#status", e => e.textContent))) break; }
  status = await app.$eval("#status", e => e.textContent);
  check(status === "Saved 22 photos and 6 videos with the reviews to Downloads/serum assets/.", `download finished: "${status}"`);
  const pdir = path.join(dl, "serum assets", "Glow Serum 30ml (B0MEDIA001)");
  const ls = d => fs.existsSync(d) ? fs.readdirSync(d) : [];
  check(ls(path.join(pdir, "photos")).length === 22 && ls(path.join(pdir, "videos")).length === 6, `22 photos and 6 videos saved: ${ls(pdir).join(", ")}`);
  const read = f => fs.existsSync(path.join(pdir, f)) ? fs.readFileSync(path.join(pdir, f), "latin1") : "";
  check(read("photos/5star_R015X000_1.jpg") === "JPEG:IMGR015X000-1.jpg" && read("product.jpg") === "JPEG:main-B0MEDIA001.jpg", "photos and the product image are the real files");
  check(read("videos/5star_R015X000_1.mp4") === "MP4:R015X000.mp4", "an .mp4 video is saved as is");
  check(read("videos/1star_R011X000_1.mp4") === "INIT|SEG1|SEG2|", "a streamed video is joined into one .mp4 (best stream, init piece first)");
  const md = fs.existsSync(path.join(pdir, "reviews.md")) ? fs.readFileSync(path.join(pdir, "reviews.md"), "utf8") : "";
  check(/^# Glow Serum 30ml/.test(md) && md.includes("](photos/5star_R015X000_1.jpg)") && md.includes("[Video 2: ★★★★★ Title 5-0](videos/5star_R015X000_1.mp4)"), "reviews.md shows the saved photos and links the saved videos");
  check(parseCsv(fs.existsSync(path.join(pdir, "reviews.csv")) ? fs.readFileSync(path.join(pdir, "reviews.csv"), "utf8") : "").length - 1 === 12, "reviews.csv has the product and its 11 reviews");
  check(!fs.existsSync(path.join(pdir, "not saved.txt")), "nothing failed to save");

  // Send to Notion: a wrong secret is explained; the right one makes the page, uploading photos and videos.
  await app.type("#notionToken", "ntn_wrong");
  await app.type("#notionParent", "https://www.notion.so/team/Assets-1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d?pvs=4");
  await app.click("#notionSend");
  for (let i = 0; i < 40; i++) { await sleep(250); if (/Notion/.test(await app.$eval("#status", e => e.textContent))) break; }
  status = await app.$eval("#status", e => e.textContent);
  check(/didn't accept the integration secret/.test(status), `a wrong secret is explained: "${status}"`);
  await app.$eval("#notionToken", e => { e.value = ""; });
  await app.type("#notionToken", "ntn_test");
  mocks.state.notion.splice(0);
  await app.click("#notionSend");
  for (let i = 0; i < 240; i++) { await sleep(500); if (/Sent to Notion/.test(await app.$eval("#notionMsg", e => e.textContent))) break; }
  const calls = mocks.state.notion, of = (m, re) => calls.filter(c => c.method === m && re.test(c.path));
  const pageLink = await app.$eval("#notionMsg", e => (e.querySelector("a") || {}).href || "");
  check(/Sent to Notion: Glow Serum 30ml/.test(await app.$eval("#notionMsg", e => e.textContent)) && /^https:\/\/www\.notion\.so\/page_\d+$/.test(pageLink),
    `the result links the new page: "${await app.$eval("#notionMsg", e => e.textContent)}" ${pageLink}`);
  check(calls.length > 0 && calls.every(c => c.auth === "Bearer ntn_test" && c.version === "2022-06-28"), "every Notion call carries the secret and the API version");
  check(of("POST", /^\/v1\/file_uploads$/).length === 26 && of("POST", /\/send$/).length === 26, `26 photos and .mp4 videos uploaded (streams are linked): ${of("POST", /^\/v1\/file_uploads$/).length}`);
  check(of("POST", /\/send$/).some(c => /JPEG:IMGR015X000-1\.jpg/.test(c.body.multipart)), "the uploads carry the files' bytes");
  const pageCall = of("POST", /^\/v1\/pages$/)[0], pb = pageCall && pageCall.body;
  check(!!pb && pb.parent.page_id === "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d" && pb.properties.title.title[0].text.content === "Glow Serum 30ml" && pb.cover.external.url === "https://m.media-amazon.com/images/I/main-B0MEDIA001.jpg",
    "the page goes under the linked page, titled with the product, with its image as the cover");
  const appends = of("PATCH", /\/children$/), top = appends.filter(c => /page_/.test(c.path)).flatMap(c => c.body.children);
  const imgs = top.filter(b => b.type === "column_list").flatMap(b => b.children.flatMap(c => c.children)).filter(b => b.type === "image");
  check(imgs.length === 22 && imgs.every(b => b.image.type === "file_upload"), `the gallery has the 22 uploaded photos: ${imgs.length}`);
  check(top.filter(b => b.type === "video").length === 4 && top.filter(b => b.type === "heading_2" && b.heading_2.is_toggleable).length === 4, "4 uploaded videos and a toggle per star level");
  check(appends.filter(c => /blk_/.test(c.path)).length === 4, "each star level's reviews are added inside its toggle");
  await app.screenshot({ path: path.join(OUT, "assets-done.png"), fullPage: true });
  await app.reload();
  await sleep(800);
  check(await app.$eval("#notionToken", e => e.value) === "ntn_test" && /1a2b3c4d/.test(await app.$eval("#notionParent", e => e.value)), "the Notion settings are remembered");

  await browser.close();
  server.close();
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nAll end-to-end checks passed.");
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

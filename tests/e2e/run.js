// End-to-end test: loads the unpacked extension into Chrome for Testing, points the six sites at local mocks, pastes a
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
    args: [`--host-resolver-rules=${rules}`, "--ignore-certificate-errors", "--window-size=1280,1000"],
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
    "https://www.ulta.com/p/hydrating-facial-cleanser-pimprod1000001?sku=2501234",
    "https://www.ulta.com/p/lash-paradise-mascara-pimprod1000002",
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
  check(status === "14 links added (2 Reddit, 2 YouTube, 4 Amazon, 2 TikTok, 2 Trustpilot, 2 Ulta).", `adding links: "${status}"`);
  check((await app.$$("#list li[data-s]")).length === 14 && (await app.$$("#list .group")).length === 6, "Universal lists all 14 links in 6 platform groups");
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
  check(/^Grab all \(10\)$/.test(await app.$eval("#grab", e => e.textContent)), "Universal offers to start the 10 links not already grabbing");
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
  const leftover = (await browser.pages()).map(pg => pg.url()).filter(u => /worker\.html|^https:\/\/[^/]*(amazon|reddit|tiktok|trustpilot|ulta)/.test(u));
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
    pimprod1000001: 60, pimprod1000002: 30,
  };
  for (const [id, n] of Object.entries(expect)) {
    const j = byLabel[id];
    check(j && j.status === "done" && j.items === n, `${id}: ${j ? `${j.status}, ${j.items} items (want ${n})${j.note ? `, note "${j.note}"` : ""}${j.error ? `, error "${j.error}"` : ""}` : "missing"}`);
  }
  check(jobs.length === 14, `14 jobs (short and share links resolved in place): ${jobs.length}`);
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
  const ul1 = core.unpackThread(data["d:ulta_pimprod1000001"]), ul2 = core.unpackThread(data["d:ulta_pimprod1000002"]);
  check(ul1.product.brand === "CeraVe" && ul1.product.title === "Hydrating Facial Cleanser" && ul1.product.reviewCount === 60, `Ulta product details read: ${JSON.stringify(ul1.product)}`);
  check(byLabel.pimprod1000001?.title === "CeraVe Hydrating Facial Cleanser", `Ulta job titled with brand and product: "${byLabel.pimprod1000001?.title}"`);
  const ulRows = core.buildRows("ulta", ul1, "lean");
  check(ulRows.filter(r => r.Type === "reply").length === 12 && ulRows[1].Details === "Pros: Gentle, Hydrating | Skin Type: Dry" && /^\d{4}-\d\d-\d\d \d\d:/.test(ulRows[1].Time), "Ulta rows carry brand replies, details and dates");
  check(mocks.state.hits["ulta:api:pimprod1000001:25"] > 0 && mocks.state.hits["ulta:api:pimprod1000002:25"] > 0 && ul2.reviews.size === 30, "Ulta paged through the review service, from the widget's request and from the page's config");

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
  check(await app.$eval("#download", e => e.textContent) === "Download 6 CSVs · 1,008 rows", `Universal downloads 6 CSVs, total rows on the button: "${await app.$eval("#download", e => e.textContent)}"`);
  await app.click("#download");
  for (let i = 0; i < 40 && fs.readdirSync(dl).filter(f => f.startsWith("skincare_")).length < 6; i++) await sleep(250);
  await sleep(500);
  for (const p of core.PLATFORMS) {
    const name = `skincare_${p}.csv`;
    if (!fs.existsSync(path.join(dl, name))) { check(false, `${name} downloaded`); continue; }
    const table = parseCsv(fs.readFileSync(path.join(dl, name), "utf8"));
    const want = Object.entries(expect).filter(([id]) => byLabel[id]?.platform === p).reduce((a, [, n]) => a + n, 0);
    check(table[0].join() === core.COLUMN_SETS[p].lean.join() && table.length - 1 >= want, `${name}: Lean header matches the original tool, ${table.length - 1} rows for ${want} items`);
  }
  check(fs.readdirSync(dl).filter(f => f.startsWith("skincare_")).length === 6, "6 separate CSVs, one per platform, named with the prefix");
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

  await browser.close();
  server.close();
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nAll end-to-end checks passed.");
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

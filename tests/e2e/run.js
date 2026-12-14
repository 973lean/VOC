// End-to-end test: loads the unpacked extension into Chrome for Testing, points the five sites at local mocks and runs
// the shared flow (flow.js), then checks what only the extension has (closing the page mid-run, the right-click menu).
// Run: npm run test:e2e   (add --headed to watch)
const fs = require("fs"), os = require("os"), path = require("path"), https = require("https"), http = require("http");
const puppeteer = require("puppeteer");
const mocks = require("./mocks.js");
const { flow, cert, sleep, text } = require("./flow.js");

const EXT = path.resolve(__dirname, "../../extension");
const OUT = path.join(__dirname, "out");
const headed = process.argv.includes("--headed");
const failures = [];
const check = (ok, what) => { console.log(`${ok ? "  ok  " : "  FAIL"} ${what}`); if (!ok) failures.push(what); };

(async () => {
  fs.rmSync(path.join(OUT, "downloads"), { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, "downloads"), { recursive: true });
  const server = https.createServer(cert(OUT), mocks.handler);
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
    args: [`--host-resolver-rules=${rules}`, "--no-proxy-server", "--ignore-certificate-errors", "--window-size=1280,1000"],
  });
  const swTarget = await browser.waitForTarget(t => t.type() === "service_worker" && t.url().endsWith("background.js"), { timeout: 20000 });
  const extId = new URL(swTarget.url()).host;
  const sw = await swTarget.worker();
  sw.on("console", m => { if (m.type() === "error") console.log("   [service worker]", m.text()); });
  console.log("Extension loaded:", extId);


  const open = async file => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1180, height: 900 });
    page.on("pageerror", e => { console.log("   [page error]", e.message); failures.push("page error: " + e.message); });
    await page.goto(`chrome-extension://${extId}/${file}`);
    return page;
  };
  const storage = (page, keys = null) => page.evaluate(k => chrome.storage.local.get(k), keys);

  const dl = path.join(OUT, "downloads");
  const app = await flow({
    name: "ext", browser, check, OUT, dl, mocks, storage,
    open: hash => open("app.html" + hash),
    // Closing the page mustn't stop the runs.
    reopen: async page => { await page.close(); await sleep(4000); return open("app.html"); },
    sitePages: async () => (await browser.pages()).map(pg => pg.url()).filter(u => /worker\.html|^https:\/\/[^/]*(amazon|reddit|tiktok|trustpilot)/.test(u)),
  });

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
  // With the VOC app's code set, right-clicked links go to the desktop app over its local connection instead.
  const got = [];
  const fakeApp = http.createServer((req, res) => {
    let body = ""; req.on("data", d => body += d);
    req.on("end", () => { got.push({ origin: req.headers.origin, code: req.headers["x-voc-code"], body }); res.writeHead(200, { "content-type": "application/json" }); res.end('{"by":{"amazon":1},"dupes":{}}'); });
  });
  await new Promise(r => fakeApp.listen(47613, "127.0.0.1", r));
  await app.evaluate(async () => chrome.storage.local.set({ options: { ...(await chrome.storage.local.get("options")).options, appCode: "testcode" } }));
  await sleep(300);
  menu = await worker.evaluate(() => onMenu({ menuItemId: "ctc-link", linkUrl: "https://www.amazon.com.au/dp/B0DESK0001" }, {}));
  check(menu.sent === 1 && menu.added === 1 && got.length === 1 && got[0].code === "testcode" && /^chrome-extension:\/\//.test(got[0].origin) &&
    JSON.parse(got[0].body).links[0] === "https://www.amazon.com.au/dp/B0DESK0001", `a right-clicked link goes to the VOC app with its code: ${JSON.stringify(got)}`);
  check(!(await storage(app, "jobs")).jobs.some(j => j.id === "B0DESK0001"), "and isn't added to the extension's own list");
  check(await worker.evaluate(() => chrome.action.getBadgeText({})) === "+1", "the toolbar icon shows +1");
  fakeApp.close();
  await app.evaluate(async () => chrome.storage.local.set({ options: { ...(await chrome.storage.local.get("options")).options, appCode: "" } }));
  await search.close();
  await app.goto(`chrome-extension://${extId}/app.html#reddit`);
  await sleep(1400);
  const added = await app.evaluate(() => [...document.querySelectorAll("#list li")].map(li => li.textContent));
  check(["Can anything be done for daily incontinence?~51 comments · waiting", "Sleep deprivation, a caregiver's take~46 comments · waiting", "Is it cruel to take his bed away?~168 comments · waiting"].every(t => added.some(a => a.startsWith(t))), "the added threads show on the Reddit page with their titles and comment counts");
  check(await text(app, "#redditTotal") === "~424 comments", `the Reddit total counts grabbed and waiting threads: "${await text(app, "#redditTotal")}"`);
  await app.screenshot({ path: path.join(OUT, "reddit-counts.png"), fullPage: true });

  await browser.close();
  server.close();
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nAll end-to-end checks passed.");
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

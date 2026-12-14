// End-to-end test of the extension and the desktop app working together: starts the desktop app (Electron) and Chrome
// with the extension, pairs them with the app's code, and checks they show one list, both show they're connected to
// the same installs, changes made on either side appear on the other, a grab started from Chrome runs in the app, the
// CSV downloads in Chrome, versions apart are refused, and the extension notices the app closing and coming back.
// Run: npm run test:link   (on Linux without a display: xvfb-run -a npm run test:link)
const fs = require("fs"), os = require("os"), path = require("path"), https = require("https"), http = require("http"), { spawn } = require("child_process");
const puppeteer = require("puppeteer");
const mocks = require("./mocks.js");
const { cert, sleep, parseCsv } = require("./flow.js");

const ROOT = path.resolve(__dirname, "../.."), DESKTOP = path.join(ROOT, "desktop"), EXT = path.join(ROOT, "extension");
const OUT = path.join(__dirname, "out");
const failures = [];
const check = (ok, what) => { console.log(`${ok ? "  ok  " : "  FAIL"} ${what}`); if (!ok) failures.push(what); };
const until = async (test, ms = 15000) => { for (let t = 0; t < ms; t += 250) { if (await test().catch(() => false)) return true; await sleep(250); } return false; };

(async () => {
  const dl = path.join(OUT, "link-downloads");
  fs.rmSync(dl, { recursive: true, force: true });
  fs.mkdirSync(dl, { recursive: true });
  const server = https.createServer(cert(OUT), mocks.handler);
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const rules = mocks.HOSTS.map(h => `MAP ${h} 127.0.0.1:${server.address().port}`).join(", ");
  mocks.state.amazonLoggedIn = true;

  // ---------- the desktop app ----------
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "ctc-link-app-"));
  const linkPort = 47900 + Math.floor(Math.random() * 90);
  const electron = require(path.join(DESKTOP, "node_modules", "electron"));
  async function startApp() {
    const port = String(9400 + Math.floor(Math.random() * 400));
    const proc = spawn(electron, [DESKTOP, ...(process.platform === "linux" ? ["--no-sandbox"] : [])], {
      env: { ...process.env, CTC_TEST_RULES: rules, CTC_DEBUG_PORT: port, CTC_DOWNLOADS: dl, CTC_USER_DATA: userData, CTC_LINK_PORT: String(linkPort) },
      stdio: "ignore",
    });
    let b = null;
    for (let i = 0; i < 40 && !b; i++) { await sleep(500); b = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null }).catch(() => null); }
    if (!b) throw new Error("The desktop app didn't start");
    const page = await (await b.waitForTarget(t => t.url().startsWith("ctc://app/app.html"), { timeout: 20000 })).page();
    page.on("pageerror", e => { console.log("   [app page error]", e.message); failures.push("app page error: " + e.message); });
    await sleep(1200);
    return { proc, b, page };
  }
  let { proc, b: appBrowser, page: deskPage } = await startApp();
  const deskStore = (keys = null) => deskPage.evaluate(k => chrome.storage.local.get(k), keys);
  await deskPage.evaluate(() => chrome.storage.local.set({ options: { ...DEFAULT_OPTIONS, pauseMin: 0, pauseMax: 0 } }));
  const code = await deskPage.$eval("#linkCode", e => e.textContent);
  const appId = (await deskPage.$eval("#version", e => e.textContent)).match(/#([0-9a-f]{4})/)?.[1];
  console.log("Desktop app started");

  // ---------- Chrome with the extension ----------
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ctc-link-chrome-"));
  fs.mkdirSync(path.join(profile, "Default"), { recursive: true });
  fs.writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify({ download: { default_directory: dl, prompt_for_download: false } }));
  const chrome = await puppeteer.launch({ headless: true, userDataDir: profile, pipe: true, enableExtensions: [EXT], args: ["--no-proxy-server", "--window-size=1280,1000"] });
  const sw = await chrome.waitForTarget(t => t.type() === "service_worker" && t.url().endsWith("background.js"), { timeout: 20000 });
  const extId = new URL(sw.url()).host;
  const ext = await chrome.newPage();
  await ext.setViewport({ width: 1180, height: 900 });
  ext.on("pageerror", e => { console.log("   [extension page error]", e.message); failures.push("extension page error: " + e.message); });
  await ext.goto(`chrome-extension://${extId}/app.html`);
  await sleep(600);
  check(await ext.$eval("#linkPill", e => e.hidden), "not paired: the extension shows no connection badge");

  // ---------- pair ----------
  await ext.evaluate((code, port) => chrome.storage.local.set({ appLink: { code, port } }), code, linkPort);
  check(await until(async () => /^VOC \d+\.\d+\.\d+ #[0-9a-f]{4}$/.test(await ext.$eval("#linkPillText", e => e.textContent))), `the extension shows it's connected: "${await ext.$eval("#linkPillText", e => e.textContent)}"`);
  const pillText = await ext.$eval("#linkPillText", e => e.textContent);
  check(pillText.endsWith("#" + appId), `and to this app install (#${appId}): "${pillText}"`);
  const extIdShort = (await ext.$eval("#version", e => e.textContent)).match(/#([0-9a-f]{4})/)?.[1];
  check(await until(async () => !(await deskPage.$eval("#linkPill", e => e.hidden)) && await deskPage.$eval("#linkPillText", e => e.textContent) === "Chrome"), "the app shows Chrome is connected");
  const chromeStatus = await deskPage.$eval("#chromeStatus", e => e.textContent);
  check(chromeStatus.startsWith("Connected · extension ") && chromeStatus.endsWith("#" + extIdShort), `and which extension install (#${extIdShort}): "${chromeStatus}"`);
  await ext.screenshot({ path: path.join(OUT, "link-ext-connected.png") });
  await deskPage.screenshot({ path: path.join(OUT, "link-app-connected.png") });

  // ---------- one list: links added in Chrome are the app's ----------
  await ext.evaluate(t => {
    const dt = new DataTransfer(); dt.setData("text", t);
    document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, ["https://www.reddit.com/r/test/comments/abc123/x/", "https://www.youtube.com/watch?v=AAAAAAAAAAA"].join("\n"));
  check(await until(async () => (await deskStore("jobs")).jobs?.length === 2), "links pasted in Chrome are in the app's list");
  check(await until(async () => await deskPage.$eval('[data-num="reddit"]', e => e.textContent) === "1"), "the app's Home shows them straight away");
  check(!((await ext.evaluate(() => chrome.storage.local.get("jobs"))).jobs || []).length, "the extension keeps no list of its own");
  await deskPage.evaluate(() => { const dt = new DataTransfer(); dt.setData("text", "https://www.trustpilot.com/review/example.com"); document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
  check(await until(async () => await ext.$eval('[data-num="trustpilot"]', e => e.textContent) === "1"), "a link added in the app appears in Chrome");

  // Settings and notes are shared too.
  await ext.click('.tab[data-mode="amazon"]');
  await ext.click('.limit[data-for="amazon"] input[data-opt="amazon.per"]', { clickCount: 3 });
  await ext.type('.limit[data-for="amazon"] input[data-opt="amazon.per"]', "50");
  check(await until(async () => (await deskStore("options")).options.amazon.per === 50), "a setting changed in Chrome changes the app's");
  check(await until(async () => await deskPage.$eval('[data-cap="amazon"]', e => e.textContent) === "50 per star"), "and the app shows it");
  await deskPage.click("h1"); await deskPage.keyboard.type("Shared idea"); await deskPage.keyboard.press("Enter");
  check(await until(async () => await ext.$eval("#notesCount", e => e.textContent) === "1"), "a note taken in the app shows in Chrome");

  // ---------- grab from Chrome: it runs in the app ----------
  await ext.click('.tab[data-mode="all"]');
  await sleep(300);
  check(await ext.$eval("#grab", e => e.textContent) === "Grab all (3)", "Chrome offers to grab the app's 3 links");
  await ext.click("#grab");
  check(await until(async () => (await deskStore("run")).run.platforms.length > 0, 5000), "pressing Grab all in Chrome starts the app");
  check(await until(async () => { const { jobs, run } = await deskStore(["jobs", "run"]); return !run.platforms.length && jobs.every(j => j.status === "done"); }, 90000), "the app grabs all 3");
  check(await until(async () => await ext.$eval('[data-saved="reddit"]', e => e.textContent) === "1 done"), "Chrome shows the progress live");
  await ext.click('.tab[data-mode="reddit"]');
  await sleep(1500);
  await ext.click("#download");
  const csv = path.join(dl, `reddit_${new Date().toISOString().slice(0, 10)}.csv`);
  check(await until(async () => fs.existsSync(csv), 10000) && parseCsv(fs.readFileSync(csv, "utf8")).length - 1 === 158, "Chrome downloads the CSV of what the app grabbed (158 rows)");
  await ext.screenshot({ path: path.join(OUT, "link-ext-done.png") });

  // ---------- versions apart are refused, and both sides say so ----------
  const raw = (p, headers) => new Promise(resolve => {
    const req = http.request({ host: "127.0.0.1", port: linkPort, path: p, method: "POST", headers: { origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop", "x-voc-code": code, "content-type": "application/json", ...headers } },
      res => { let s = ""; res.on("data", d => s += d); res.on("end", () => resolve(res.statusCode)); });
    req.end('{"keys":["jobs"]}');
  });
  check(await raw("/get", { "x-voc-ext": "9.9.9 ffff 99" }) === 409, "an extension speaking another version is refused");
  check(await until(async () => await deskPage.$eval("#linkPillText", e => e.textContent) === "Update extension", 12000), "and the app says which side to update");

  // ---------- the app closes and comes back ----------
  appBrowser.disconnect();
  proc.kill();
  await new Promise(r => proc.once("exit", r));
  check(await until(async () => await ext.$eval("#linkPillText", e => e.textContent) === "VOC isn't open", 10000), "Chrome notices the app closed");
  ({ proc, b: appBrowser, page: deskPage } = await startApp());
  check(await until(async () => (await ext.$eval("#linkPillText", e => e.textContent)).startsWith("VOC "), 20000), "and reconnects when it's back");
  check(await until(async () => await ext.$eval('[data-saved="reddit"]', e => e.textContent) === "1 done"), "showing the same list");
  check(await until(async () => await deskPage.$eval("#linkPillText", e => e.textContent) === "Chrome", 12000), "the app shows Chrome connected again");

  // ---------- unpairing brings back the extension's own list ----------
  await ext.evaluate(() => chrome.storage.local.set({ appLink: null }));
  check(await until(async () => await ext.$eval("#linkPill", e => e.hidden) && await ext.$eval('[data-num="reddit"]', e => e.textContent) === "0"), "unpaired, the extension shows its own (empty) list");

  await chrome.close();
  appBrowser.disconnect();
  proc.kill();
  server.close();
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nAll link checks passed.");
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

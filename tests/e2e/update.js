// Self-update test: loads a copy of the extension, raises the version in the copy's manifest on disk, and checks the
// extension reloads into it by itself, reopens the app and says so, and only tries each version once.
// Run: npm run test:update
const fs = require("fs"), os = require("os"), path = require("path");
const puppeteer = require("puppeteer");

const failures = [];
const check = (ok, what) => { console.log(`${ok ? "  ok  " : "  FAIL"} ${what}`); if (!ok) failures.push(what); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), "ctc-ext-"));
  fs.cpSync(path.resolve(__dirname, "../../extension"), ext, { recursive: true });
  const manifestPath = path.join(ext, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const from = manifest.version, to = from.replace(/\d+$/, n => Number(n) + 1);

  const browser = await puppeteer.launch({ headless: true, pipe: true, enableExtensions: [ext], userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), "ctc-upd-")) });
  const isWorker = t => t.type() === "service_worker" && t.url().endsWith("background.js");
  const first = await browser.waitForTarget(isWorker, { timeout: 20000 });
  const extId = new URL(first.url()).host;
  const app = await browser.newPage();
  await app.goto(`chrome-extension://${extId}/app.html`);
  await sleep(500);
  check(await app.$eval("#version", e => e.textContent) === `Version ${from}`, `the menu shows the version (${from})`);
  await app.goto(`chrome-extension://${extId}/app.html#amazon`);
  await sleep(300);

  // Same version on disk: nothing happens.
  let sw = await first.worker();
  await sw.evaluate(() => checkForUpdate());
  await sleep(1500);
  check(!app.isClosed() && (await app.evaluate(() => chrome.runtime.getManifest().version)) === from, `no reload while the version on disk is unchanged (${from})`);

  // Newer version on disk: it reloads into it and reopens the app where it was.
  fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, version: to }, null, 2));
  const closed = new Promise(r => app.once("close", r));
  await sw.evaluate(() => checkForUpdate()).catch(() => {});
  await Promise.race([closed, sleep(10000)]);
  check(app.isClosed(), "the extension reloads (its open page closes)");
  const reopened = await browser.waitForTarget(t => t.url() === `chrome-extension://${extId}/app.html#amazon` && t.type() === "page", { timeout: 15000 }).catch(() => null);
  check(!!reopened, "the app reopens after the reload");
  if (reopened) {
    const page = await reopened.page();
    await sleep(1500);
    check(await page.evaluate(() => chrome.runtime.getManifest().version) === to, `running version ${to} now`);
    check(await page.$eval("#status", e => e.textContent) === `Updated from version ${from} to ${to}.`, "it says it was updated");
  }

  // A version it already tried isn't tried again (guards against reloading every minute). The check runs on the
  // extension's one-minute timer, so this waits for it.
  if (reopened) {
    const page = await reopened.page();
    await page.evaluate(() => chrome.storage.local.set({ updateTried: "9.9.9" }));
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, version: "9.9.9" }, null, 2));
    await sleep(70000);
    check(!page.isClosed() && (await page.evaluate(() => chrome.runtime.getManifest().version)) === to, "a version already tried isn't reloaded again");
  }

  await browser.close();
  fs.rmSync(ext, { recursive: true, force: true });
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nAll update checks passed.");
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

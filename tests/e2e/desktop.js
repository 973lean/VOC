// End-to-end test of the desktop app: starts it (Electron) with the five sites pointed at local mocks, connects
// Puppeteer to it and runs the shared flow (flow.js). On Linux without a display, run it under xvfb-run.
// Run: npm run test:desktop
const fs = require("fs"), os = require("os"), path = require("path"), https = require("https"), { spawn } = require("child_process");
const puppeteer = require("puppeteer");
const mocks = require("./mocks.js");
const { flow, cert, sleep, text } = require("./flow.js");

const DESKTOP = path.resolve(__dirname, "../../desktop");
const OUT = path.join(__dirname, "out");
const failures = [];
const check = (ok, what) => { console.log(`${ok ? "  ok  " : "  FAIL"} ${what}`); if (!ok) failures.push(what); };

(async () => {
  const dl = path.join(OUT, "desktop-downloads");
  fs.rmSync(dl, { recursive: true, force: true });
  fs.mkdirSync(dl, { recursive: true });
  const server = https.createServer(cert(OUT), mocks.handler);
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const rules = mocks.HOSTS.map(h => `MAP ${h} 127.0.0.1:${server.address().port}`).join(", ");

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "ctc-desk-"));
  const electron = require(path.join(DESKTOP, "node_modules", "electron"));
  async function start() {
    const port = String(9400 + Math.floor(Math.random() * 400));
    const proc = spawn(electron, [DESKTOP, ...(process.platform === "linux" ? ["--no-sandbox"] : [])], {
      env: { ...process.env, CTC_TEST_RULES: rules, CTC_DEBUG_PORT: port, CTC_DOWNLOADS: dl, CTC_USER_DATA: userData },
      stdio: ["ignore", "ignore", "pipe"],
    });
    proc.stderr.on("data", d => { const s = String(d); if (/Uncaught|Error:/.test(s) && !/dbus|gpu|GLES|viz/i.test(s)) process.stderr.write("   [app] " + s); });
    let browser = null;
    for (let i = 0; i < 40 && !browser; i++) { await sleep(500); browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null }).catch(() => null); }
    if (!browser) throw new Error("The desktop app didn't start");
    const appTarget = await browser.waitForTarget(t => t.url().startsWith("ctc://app/app.html"), { timeout: 20000 });
    const engine = await (await browser.waitForTarget(t => t.url().startsWith("ctc://app/engine.html"), { timeout: 20000 })).page();
    engine.on("console", m => { if (m.type() === "error") console.log("   [engine]", m.text()); });
    engine.on("pageerror", e => { console.log("   [engine error]", e.message); failures.push("engine error: " + e.message); });
    const page = await appTarget.page();
    page.on("pageerror", e => { console.log("   [page error]", e.message); failures.push("page error: " + e.message); });
    await sleep(1000);
    return { proc, browser, page };
  }
  let { proc, browser, page } = await start();
  console.log("Desktop app started");
  check(await page.evaluate(() => document.body.classList.contains("desktop")), "the app page knows it is in the desktop app");
  check(await page.evaluate(() => !document.getElementById("updates").hidden), "Settings has an Updates section");
  check(await page.evaluate(() => navigator.userAgent).then(ua => !/Electron/i.test(ua) && /Chrome\//.test(ua)), "sites see an ordinary Chrome user agent");
  const storage = (pg, keys = null) => pg.evaluate(k => chrome.storage.local.get(k), keys);

  await flow({
    name: "desktop", browser, check, OUT, dl, mocks, storage,
    open: async hash => { if (hash) await page.evaluate(h => { location.hash = h; }, hash); return page; },
    sitePages: async () => (await browser.targets()).map(t => t.url()).filter(u => /worker\.html|^https:\/\/[^/]*(amazon|reddit|tiktok|trustpilot)/.test(u)),
  });

  // Data is kept on disk: it is still there after the app restarts.
  await sleep(1500);
  browser.disconnect();
  proc.kill();
  await new Promise(r => proc.once("exit", r));
  ({ proc, browser, page } = await start());
  check(await text(page, '[data-num="amazon"]') === "4" && await text(page, '[data-saved="amazon"]') === "4 done", "after a restart the links and what they grabbed are still there");

  browser.disconnect();
  proc.kill();
  server.close();
  console.log(failures.length ? `\n${failures.length} FAILED` : "\nAll desktop checks passed.");
  process.exit(failures.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

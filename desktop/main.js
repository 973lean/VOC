// VOC, desktop app. Runs the extension's own code (../extension) with a stand-in for the chrome.* APIs it
// uses, so both stay one codebase:
// - the engine (background.js) runs in a hidden window; the app page (app.html) in the main window;
// - sites are opened in worker windows that share one persistent, logged-in session, so you sign in once, here;
// - storage is kept in the user-data folder; CSVs are saved to Downloads;
// - it updates itself from GitHub Releases (see updater below).
const { app, BrowserWindow, ipcMain, protocol, net, shell, session, nativeTheme, webContents, Menu } = require("electron");
const fs = require("fs"), path = require("path"), { pathToFileURL } = require("url");

const EXT = app.isPackaged ? path.join(process.resourcesPath, "extension") : path.join(__dirname, "..", "extension");
const RENDERER = path.join(__dirname, "renderer");
const ORIGIN = "ctc://app/";
const EXT_VERSION = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8")).version;

// ---------- test hooks (only used by tests/e2e/desktop.js) ----------
if (process.env.CTC_USER_DATA) app.setPath("userData", process.env.CTC_USER_DATA);
// The app was called "Comments to CSV" up to 3.0.2: keep its saved data and logins by moving its folder over once.
else {
  const old = path.join(app.getPath("appData"), "Comments to CSV"), now = app.getPath("userData");
  try { if (fs.existsSync(old) && !fs.existsSync(now)) fs.renameSync(old, now); } catch (e) { console.error("moving old data", e.message); }
}
if (process.env.CTC_TEST_RULES) {
  app.commandLine.appendSwitch("host-resolver-rules", process.env.CTC_TEST_RULES);
  app.commandLine.appendSwitch("ignore-certificate-errors");
  app.commandLine.appendSwitch("no-proxy-server");
}
if (process.env.CTC_DEBUG_PORT) app.commandLine.appendSwitch("remote-debugging-port", process.env.CTC_DEBUG_PORT);

// Worker windows keep rendering when they're behind other windows or minimised: TikTok only loads more comments while
// its page is drawn.
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

if (!app.requestSingleInstanceLock()) app.exit(0);
protocol.registerSchemesAsPrivileged([{ scheme: "ctc", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

let main = null, engine = null;

// ---------- storage (chrome.storage.local / .session) ----------
// One file per key, written a moment after it changes; everything is held in memory while the app runs.
const STORE = path.join(app.getPath("userData"), "store");
const local = new Map(), sessionStore = new Map(), dirty = new Set();
const fileOf = k => path.join(STORE, encodeURIComponent(k) + ".json");
function loadStore() {
  fs.mkdirSync(STORE, { recursive: true });
  for (const f of fs.readdirSync(STORE)) {
    if (!f.endsWith(".json")) continue;
    try { local.set(decodeURIComponent(f.slice(0, -5)), JSON.parse(fs.readFileSync(path.join(STORE, f), "utf8"))); } catch {}
  }
}
let flushTimer = null;
function flush() {
  clearTimeout(flushTimer); flushTimer = null;
  for (const k of dirty) {
    try {
      if (local.has(k)) { fs.writeFileSync(fileOf(k) + ".tmp", JSON.stringify(local.get(k))); fs.renameSync(fileOf(k) + ".tmp", fileOf(k)); }
      else fs.rmSync(fileOf(k), { force: true });
    } catch (e) { console.error("store", k, e.message); }
  }
  dirty.clear();
}
const areaOf = a => a === "session" ? sessionStore : local;
function storageGet(a, keys) {
  const m = areaOf(a), out = {};
  if (keys == null) { for (const [k, v] of m) out[k] = v; return out; }
  if (typeof keys === "string") keys = [keys];
  if (Array.isArray(keys)) { for (const k of keys) if (m.has(k)) out[k] = m.get(k); return out; }
  for (const [k, d] of Object.entries(keys)) out[k] = m.has(k) ? m.get(k) : d;
  return out;
}
function changed(a, changes) {
  if (!Object.keys(changes).length) return;
  if (a === "local") { if (!flushTimer) flushTimer = setTimeout(flush, 800); }
  for (const w of [main, engine]) if (w && !w.isDestroyed()) w.webContents.send("ctc:storage", changes, a);
  if (a === "local") streamChanges(changes);
}
function storageSet(a, obj) {
  const m = areaOf(a), changes = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined) continue;
    changes[k] = { oldValue: m.get(k), newValue: v };
    m.set(k, v);
    if (a === "local") dirty.add(k);
  }
  changed(a, changes);
}
function storageRemove(a, keys) {
  const m = areaOf(a), changes = {};
  for (const k of typeof keys === "string" ? [keys] : keys || []) {
    if (!m.has(k)) continue;
    changes[k] = { oldValue: m.get(k) };
    m.delete(k);
    if (a === "local") dirty.add(k);
  }
  changed(a, changes);
}
ipcMain.handle("ctc:storage-get", (e, a, keys) => storageGet(a, keys));
ipcMain.handle("ctc:storage-set", (e, a, obj) => storageSet(a, obj));
ipcMain.handle("ctc:storage-remove", (e, a, keys) => storageRemove(a, keys));

// ---------- messages from the app page to the engine (chrome.runtime.sendMessage) ----------
let nextId = 1;
const pending = new Map();
ipcMain.handle("ctc:send", (e, msg) => new Promise(resolve => {
  if (!engine || engine.isDestroyed()) return resolve({ error: "The engine isn't running" });
  const id = nextId++;
  pending.set(id, resolve);
  engine.webContents.send("ctc:msg", id, msg);
}));
ipcMain.on("ctc:reply", (e, id, r) => { const f = pending.get(id); pending.delete(id); if (f) f(r); });

// ---------- the Chrome extension (extension/lib/link.js) ----------
// A local-only connection: it listens on 127.0.0.1 and answers only Chrome extensions (Origin chrome-extension://)
// carrying this app's code (Settings → Chrome). A paired extension shows this app's list and drives it: it reads the
// storage, changes settings and notes, sends the same commands as the app page, adds right-clicked links, and opens
// sign-in windows here. Web pages and other computers are refused.
const http = require("http"), crypto = require("crypto");
const { VOC_LINK } = require(path.join(EXT, "lib", "link.js"));
const LINK_PORT = Number(process.env.CTC_LINK_PORT) || VOC_LINK.port;
const CMDS = new Set(["add", "remove", "clear", "start", "stop", "retry", "regrab", "showWorker", "count"]);
let engineLoaded = new Promise(() => {});
async function engineSend(msg) {
  // Waits for the engine page, including one being restarted after a crash.
  for (let i = 0; i < 40 && !(engine && !engine.isDestroyed()); i++) await new Promise(r => setTimeout(r, 250));
  await engineLoaded;
  return new Promise(resolve => {
    if (!engine || engine.isDestroyed()) return resolve({ error: "The engine isn't running" });
    const id = nextId++;
    pending.set(id, resolve);
    engine.webContents.send("ctc:msg", id, msg);
  });
}

// This install's code (pasted into the extension) and its short ID (shown on both sides, to tell installs apart).
let linkCode = "", instanceId = "";
function readOrMake(name, test, make) {
  const f = path.join(app.getPath("userData"), name);
  let v = "";
  try { v = fs.readFileSync(f, "utf8").trim(); } catch {}
  if (!test(v)) { v = make(); fs.writeFileSync(f, v); }
  return v;
}
function loadLinkCode() {
  linkCode = readOrMake("link-code.txt", v => /^[a-z0-9]{20,}$/.test(v),
    () => crypto.randomBytes(15).toString("base64").replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 20).padEnd(20, "x"));
  instanceId = readOrMake("instance-id.txt", v => /^[0-9a-f]{8}$/.test(v), () => crypto.randomBytes(4).toString("hex"));
}
const sameCode = c => { const a = Buffer.from(String(c || "")), b = Buffer.from(linkCode); return a.length === b.length && crypto.timingSafeEqual(a, b); };

// The extension last heard from, and the live event streams open to it.
let chromeClient = null;
const streams = new Set();
function chromeState() {
  const c = chromeClient;
  if (!c) return { connected: false };
  return { connected: streams.size > 0 || Date.now() - c.at < 30000, version: c.version, id: c.id, api: c.api, ok: c.api === VOC_LINK.api, mine: VOC_LINK.api };
}
let lastChrome = "";
function pushChrome() {
  const s = chromeState(), j = JSON.stringify(s);
  if (j === lastChrome) return;
  lastChrome = j;
  if (main && !main.isDestroyed()) main.webContents.send("ctc:chrome", s);
}
setInterval(pushChrome, 10000).unref();
function streamChanges(changes) {
  if (!streams.size) return;
  const out = {};
  for (const [k, v] of Object.entries(changes)) out[k] = k.startsWith("d:") ? { d: true } : { newValue: v.newValue };
  const msg = `data: ${JSON.stringify(out)}\n\n`;
  for (const res of streams) res.write(msg);
}

function startLinkServer() {
  const server = http.createServer((req, res) => {
    const reply = (status, obj) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
    if (!/^chrome-extension:\/\/[a-z]{32}$/.test(req.headers.origin || "")) return reply(403, { error: "refused" });
    if (!sameCode(req.headers["x-voc-code"])) return reply(403, { error: "code" });
    const [version = "", id = "", api = "0"] = String(req.headers["x-voc-ext"] || "").split(" ");
    chromeClient = { version, id, api: Number(api) || 0, at: Date.now() };
    pushChrome();
    const url = req.url.split("?")[0];
    if (req.method !== "POST") return reply(404, { error: "not found" });
    if (url === "/ping") return reply(200, { ok: true, app: app.getVersion(), id: instanceId, api: VOC_LINK.api });
    // Anything beyond saying hello needs the same protocol version on both sides.
    if (chromeClient.api !== VOC_LINK.api) return reply(409, { error: "update", api: VOC_LINK.api });
    if (url === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      res.write(": connected\n\n");
      streams.add(res);
      const beat = setInterval(() => res.write(": \n\n"), 15000);
      req.on("close", () => { clearInterval(beat); streams.delete(res); chromeClient.at = Date.now(); pushChrome(); });
      pushChrome();
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    req.on("data", d => { body += d; if (body.length > 5e6) req.destroy(); });
    req.on("end", async () => {
      let b = {};
      try { b = JSON.parse(body) || {}; } catch { return reply(400, { error: "bad request" }); }
      if (url === "/get") return reply(200, storageGet("local", Array.isArray(b.keys) ? b.keys.map(String) : b.keys == null ? null : String(b.keys)));
      if (url === "/set") {
        // Only what the app page itself changes: settings and notes. The engine owns the rest.
        const obj = {};
        for (const k of ["options", "notes"]) if (b.obj && k in b.obj) obj[k] = b.obj[k];
        storageSet("local", obj);
        return reply(200, {});
      }
      if (url === "/remove") { storageRemove("local", (Array.isArray(b.keys) ? b.keys : [b.keys]).filter(k => k === "updated")); return reply(200, {}); }
      if (url === "/send") {
        if (!b.msg || !CMDS.has(b.msg.cmd)) return reply(400, { error: "bad request" });
        return reply(200, await engineSend(b.msg));
      }
      if (url === "/open") {
        if (typeof b.url !== "string" || !/^https?:\/\/\S+$/i.test(b.url)) return reply(400, { error: "bad request" });
        siteWindow({ url: b.url, width: 1200, height: 900 }, false).show();
        return reply(200, {});
      }
      if (url === "/add") {
        if (!Array.isArray(b.links)) return reply(400, { error: "bad request" });
        // Each entry is one http(s) address without spaces; at most 2,000 per request.
        const links = b.links.filter(u => typeof u === "string" && /^https?:\/\/\S+$/i.test(u) && u.length < 2048).slice(0, 2000);
        const r = links.length ? await engineSend({ cmd: "add", text: links.join(" ") }) : { by: {}, dupes: {} };
        if (main && !main.isDestroyed()) main.webContents.send("ctc:added", r);
        return reply(200, r);
      }
      reply(404, { error: "not found" });
    });
  });
  server.on("error", e => console.error("link server", e.message));
  server.listen(LINK_PORT, "127.0.0.1");
}
ipcMain.handle("ctc:link-code", () => linkCode);
ipcMain.handle("ctc:identity", () => ({ code: linkCode, id: instanceId, version: app.getVersion() }));
ipcMain.handle("ctc:chrome-state", () => chromeState());
// The Chrome extension ships inside the app and is updated with it: Chrome loads it from this folder.
ipcMain.handle("ctc:show-extension", () => { shell.openPath(EXT); return EXT; });

// ---------- worker windows and tabs (chrome.windows / chrome.tabs) ----------
// A "tab" is a window's webContents; its id is the webContents id.
const failed = new Set(); // tabs showing an error page
const toEngine = (...a) => { if (engine && !engine.isDestroyed()) engine.webContents.send(...a); };
const extUrl = u => String(u || "").replace(/^chrome-extension:\/\/[^/]+\//, ORIGIN);

function track(win) {
  const wc = win.webContents, id = wc.id;
  wc.on("did-start-loading", () => { failed.delete(id); toEngine("ctc:tab-updated", id, { status: "loading" }, { id, url: wc.getURL() }); });
  wc.on("did-stop-loading", () => toEngine("ctc:tab-updated", id, { status: "complete" }, { id, url: wc.getURL(), status: "complete" }));
  wc.on("did-fail-load", (e, code, desc, url, isMain) => { if (isMain && code !== -3) failed.add(id); });
  wc.on("destroyed", () => { failed.delete(id); toEngine("ctc:tab-removed", id); });
  wc.setWindowOpenHandler(({ url }) => { wc.loadURL(url); return { action: "deny" }; });
}

function siteWindow(opts, worker) {
  const win = new BrowserWindow({
    width: opts.width || 1100, height: opts.height || 860, show: false, autoHideMenuBar: true, title: "VOC",
    icon: path.join(__dirname, "build", "icon.png"), backgroundColor: nativeTheme.shouldUseDarkColors ? "#0f0f10" : "#f7f7f5",
    webPreferences: worker ? { preload: path.join(__dirname, "worker-preload.js"), contextIsolation: false, sandbox: true, backgroundThrottling: false } : { sandbox: true },
  });
  track(win);
  win.loadURL(extUrl(opts.url)).catch(() => {});
  return win;
}

ipcMain.handle("ctc:win-create", (e, opts) => {
  const win = siteWindow(opts, true);
  if (opts.focused === false) win.showInactive(); else win.show();
  return { id: win.id, tabs: [{ id: win.webContents.id }] };
});
ipcMain.handle("ctc:win-update", (e, id, o) => {
  const win = BrowserWindow.fromId(id);
  if (!win || win.isDestroyed()) throw new Error(`No window with id: ${id}`);
  if (o.state === "minimized") win.minimize();
  if (o.state === "normal" && win.isMinimized()) win.restore();
  if (o.focused) { win.show(); win.focus(); }
  return { id };
});
ipcMain.handle("ctc:win-remove", (e, id) => { const win = BrowserWindow.fromId(id); if (win && !win.isDestroyed()) win.destroy(); });
const tabOf = id => { const wc = webContents.fromId(id); if (!wc || wc.isDestroyed()) throw new Error(`No tab with id: ${id}`); return wc; };
ipcMain.handle("ctc:tab-get", (e, id) => {
  const wc = tabOf(id), win = BrowserWindow.fromWebContents(wc);
  return { id, windowId: win ? win.id : -1, url: wc.getURL(), status: wc.isLoading() ? "loading" : "complete" };
});
ipcMain.handle("ctc:tab-update", (e, id, o) => { const wc = tabOf(id); if (o.url) wc.loadURL(extUrl(o.url)).catch(() => {}); return { id }; });
// A normal window for signing in to a site, sharing the workers' session.
ipcMain.handle("ctc:tab-create", (e, o) => { const win = siteWindow({ url: o.url, width: 1200, height: 900 }, false); win.show(); return { id: win.webContents.id }; });

// chrome.scripting.executeScript: runs the function's source in the tab, in its own world (ISOLATED) or the page's (MAIN).
ipcMain.handle("ctc:exec", async (e, id, world, src, args) => {
  const wc = tabOf(id);
  if (failed.has(id)) throw new Error("Frame is showing error page");
  const code = `(${src}).apply(null, ${JSON.stringify(args || [])})`;
  return world === "MAIN" ? wc.executeJavaScript(code, true) : wc.executeJavaScriptInIsolatedWorld(1001, [{ code }], true);
});

// chrome.downloads.download: CSVs go to the Downloads folder, numbered if the name is taken.
ipcMain.handle("ctc:save", (e, name, bytes) => {
  const dir = process.env.CTC_DOWNLOADS || app.getPath("downloads");
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(name), base = path.basename(name, ext);
  let file = path.join(dir, name);
  for (let n = 1; fs.existsSync(file); n++) file = path.join(dir, `${base} (${n})${ext}`);
  fs.writeFileSync(file, Buffer.from(bytes));
  return path.basename(file);
});

// ---------- updates ----------
// New versions are published to GitHub Releases by .github/workflows/desktop.yml on every push to main. The repo is
// private, so the build carries a read-only token (update-config.json, written by that workflow). New versions download
// in the background and install when you restart (the button) or next quit.
let updateState = { state: "off" };
function setUpdate(s) {
  updateState = s;
  if (main && !main.isDestroyed()) main.webContents.send("ctc:update", s);
}
let updater = null;
function startUpdater() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "update-config.json"), "utf8")); } catch {}
  if (!app.isPackaged || !cfg.token) return;
  updater = require("electron-updater").autoUpdater;
  updater.setFeedURL({ provider: "github", owner: "973lean", repo: "VOC", private: true, token: cfg.token });
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on("checking-for-update", () => { if (updateState.state !== "ready") setUpdate({ state: "checking" }); });
  updater.on("update-not-available", () => setUpdate({ state: "none" }));
  updater.on("update-available", i => setUpdate({ state: "available", version: i.version }));
  updater.on("download-progress", p => setUpdate({ state: "downloading", percent: p.percent }));
  updater.on("update-downloaded", i => setUpdate({ state: "ready", version: i.version }));
  updater.on("error", e => { console.error("update", e && e.message); if (updateState.state !== "ready") setUpdate({ state: "error" }); });
  const check = () => { if (updateState.state !== "ready") updater.checkForUpdates().catch(() => {}); };
  setTimeout(check, 8000);
  setInterval(check, 30 * 60000);
  setUpdate({ state: "none" });
}
ipcMain.handle("ctc:update-state", () => updateState);
ipcMain.handle("ctc:update-check", () => { if (updater) updater.checkForUpdates().catch(() => {}); else setUpdate({ state: "off" }); });
ipcMain.handle("ctc:update-install", () => { if (updater && updateState.state === "ready") { flush(); updater.quitAndInstall(true, true); } });

// ---------- app ----------
function serve() {
  // ctc://app/<file>: the desktop's own files (renderer/) first, then the extension's.
  protocol.handle("ctc", async req => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, "");
    if (rel.includes("..")) return new Response("Not found", { status: 404 });
    const file = [path.join(RENDERER, rel), path.join(EXT, rel)].find(f => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!file) return new Response("Not found", { status: 404 });
    if (rel === "app.html") {
      // The page is the extension's; the desktop adds its chrome.* stand-in before anything else runs.
      const html = fs.readFileSync(file, "utf8").replace("<head>", '<head>\n<script src="desktop-shim.js"></script>');
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    return net.fetch(pathToFileURL(file).toString());
  });
}

function bridgePrefs(extra = {}) {
  return {
    preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: false, backgroundThrottling: false,
    additionalArguments: [`--ctc-version=${app.getVersion()}`, `--ctc-ext-version=${EXT_VERSION}`], ...extra,
  };
}

function openMain() {
  if (main && !main.isDestroyed()) { if (main.isMinimized()) main.restore(); main.show(); main.focus(); return; }
  const dark = nativeTheme.shouldUseDarkColors;
  main = new BrowserWindow({
    width: 1200, height: 860, minWidth: 760, minHeight: 560, show: false, title: "VOC",
    icon: path.join(__dirname, "build", "icon.png"), backgroundColor: dark ? "#0f0f10" : "#f7f7f5",
    titleBarStyle: "hidden", titleBarOverlay: { color: dark ? "#0f0f10" : "#f7f7f5", symbolColor: dark ? "#f2f2f0" : "#141414", height: 56 },
    webPreferences: bridgePrefs(),
  });
  main.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  main.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(ORIGIN)) { e.preventDefault(); shell.openExternal(url); } });
  main.once("ready-to-show", () => main.show());
  main.on("closed", () => { main = null; app.quit(); });
  main.loadURL(ORIGIN + "app.html");
}

function openEngine() {
  // webSecurity off: like an extension's host permissions, the engine fetches from YouTube and Reddit directly.
  engine = new BrowserWindow({ show: false, webPreferences: bridgePrefs({ webSecurity: false }) });
  engineLoaded = new Promise(r => engine.webContents.once("did-finish-load", r));
  engine.loadURL(ORIGIN + "engine.html");
  engine.webContents.on("render-process-gone", () => { engine = null; setTimeout(openEngine, 1000); });
}

app.on("second-instance", openMain);
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // Sites see an ordinary Chrome, not "Electron".
  app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|comments-to-csv[\w-]*|Comments ?to ?CSV)\/\S+/gi, "");
  session.defaultSession.setUserAgent(app.userAgentFallback);
  loadStore();
  serve();
  openEngine();
  openMain();
  startUpdater();
  loadLinkCode();
  startLinkServer();
});
nativeTheme.on("updated", () => {
  if (!main || main.isDestroyed()) return;
  const dark = nativeTheme.shouldUseDarkColors;
  try { main.setTitleBarOverlay({ color: dark ? "#0f0f10" : "#f7f7f5", symbolColor: dark ? "#f2f2f0" : "#141414" }); } catch {}
});
app.on("before-quit", flush);
app.on("window-all-closed", () => app.quit());

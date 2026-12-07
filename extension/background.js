// The service worker: keeps the job queue (one job per link), runs it, and stores what each job grabs.
// It is the only writer of "jobs", "run" and the "d:<key>" data in chrome.storage.local; the app page reads those
// and sends commands (add, start, stop, ...) as messages. Each platform's run starts and stops on its own. Progress
// survives closing the page, and a run interrupted by Chrome stopping the worker carries on from the next waiting job.
importScripts("lib/core.js", "lib/engines.js", "lib/options.js");

const STAR_LISTS = { 5: ["five_star", "5★"], 4: ["four_star", "4★"], 3: ["three_star", "3★"], 2: ["two_star", "2★"], 1: ["one_star", "1★"] };

let jobs = [];
let run = { platforms: [], messages: {}, login: {} }; // platforms grabbing now, each one's status line, which wait for a login
let options = DEFAULT_OPTIONS;
const active = new Map();   // job -> its context while running
const lanesUp = new Set();  // lane loops currently going
let workerQueue = Promise.resolve(); // opening and closing worker windows, one at a time

const sleep = ms => new Promise(r => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const fail = (message, extra = {}) => Object.assign(new Error(message), { ctc: true }, extra);
const plural = (n, word) => `${Number(n).toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const normalRun = r => ({ platforms: [], messages: {}, login: {}, ...(r && Array.isArray(r.platforms) ? r : {}) });

// ---------- state ----------

const ready = (async () => {
  const s = await chrome.storage.local.get(["jobs", "run", "options"]);
  jobs = s.jobs || [];
  run = normalRun(s.run);
  options = mergeOptions(s.options);
  // Jobs that were running when the worker stopped start again.
  for (const j of jobs) if (j.status === "running") Object.assign(j, { status: "waiting", progress: "" });
  await chrome.storage.local.set({ jobs, run });
  if (run.platforms.length) startLanes();
  else closeWorkers();
  checkForUpdate();
  if (jobs.some(j => j.platform === "reddit" && j.id && !j.counted && !j.items)) countReddit();
})();

let saveTimer = null;
function saveJobs(now) {
  clearTimeout(saveTimer);
  if (now) return chrome.storage.local.set({ jobs });
  saveTimer = setTimeout(() => chrome.storage.local.set({ jobs }), 250);
}
function patchJob(job, patch) { Object.assign(job, patch, { updatedAt: Date.now() }); saveJobs(); }

// Turns one platform's run on or off, sets its status line, and marks whether it waits for a login.
function setPlatform(p, { on, message, login } = {}) {
  const platforms = new Set(run.platforms), messages = { ...run.messages }, logins = { ...run.login };
  if (on === true) platforms.add(p);
  if (on === false) platforms.delete(p);
  if (message !== undefined) messages[p] = message;
  if (login) logins[p] = true; else if (login === false) delete logins[p];
  run = { platforms: [...platforms], messages, login: logins };
  return chrome.storage.local.set({ run });
}
const isOn = p => run.platforms.includes(p);

chrome.storage.onChanged.addListener((ch, area) => {
  if (area === "local" && ch.options) options = mergeOptions(ch.options.newValue);
});

// The grabbed data for one link, as the add* functions expect it: a Map holding that one subject.
async function storeWith(key) {
  const k = "d:" + key, o = (await chrome.storage.local.get(k))[k], m = new Map();
  if (o) m.set(key, unpackThread(o));
  return m;
}
async function saveThread(job, key, t) {
  if (!t) return;
  await chrome.storage.local.set({ ["d:" + key]: packThread(t) });
  const s = threadSummary(job.platform, t);
  patchJob(job, { title: s.title || job.title || "", items: s.items, total: s.total ?? "", hidden: s.hidden || 0,
    ...(job.platform === "assets" ? { photos: s.photos, videos: s.videos } : {}) });
}

// ---------- commands from the page ----------

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  ready.then(() => handle(msg)).then(r => reply(r || {}), e => reply({ error: e.message }));
  return true;
});

async function handle(msg) {
  const p = msg.platform;
  switch (msg.cmd) {
    case "add": return addLinks(msg.text || "", msg.into);
    case "remove": return removeJobs(j => j.key === msg.key);
    case "clear": {
      // Universal's Clear all (no platform) clears the CSV platforms; Amazon Assets is cleared from its own page.
      const r = await removeJobs(j => p ? j.platform === p : PLATFORMS.includes(j.platform));
      for (const q of p ? [p] : PLATFORMS) await setPlatform(q, { on: false, message: "", login: false });
      return r;
    }
    case "start": return start(p);
    case "stop": return stop(p);
    case "retry":
      for (const j of jobs) if (j.platform === p && j.status === "failed") Object.assign(j, { status: "waiting", error: "", attempts: 0 });
      saveJobs(true);
      return start(p);
    case "regrab": {
      const j = jobs.find(x => x.key === msg.key);
      if (j && !active.has(j)) patchJob(j, { status: "waiting", error: "", note: "", attempts: 0 });
      return {};
    }
    case "showWorker": return showWorker();
    case "count":
      for (const j of jobs) if (j.platform === "reddit" && !j.items && !active.has(j)) j.counted = false;
      return countReddit();
  }
  return { error: "Unknown command" };
}

function hostOf(link) {
  if (link.platform === "amazon" || link.platform === "assets") return amazonLink(link.raw)?.host || "";
  if (link.platform === "trustpilot") return trustpilotLink(link.raw)?.host || "www.trustpilot.com";
  return "";
}

function newJob(link) {
  return {
    ...link, host: hostOf(link), user: link.platform === "tiktok" ? tiktokLink(link.raw)?.user || "" : "",
    status: "waiting", progress: "", note: "", error: "", title: "", items: 0, total: "", hidden: 0, attempts: 0, addedAt: Date.now(),
  };
}

// Links go to their own platform's list, whichever platform's page they were pasted on. Amazon links pasted on the
// Amazon Assets page ("into" is "assets") go to Amazon Assets.
function addLinks(text, into) {
  const by = {}, dupes = {};
  for (const token of text.split(/[\s,]+/).filter(Boolean)) {
    const link = parseLinkFor(token, into);
    if (!link) continue;
    if (link.platform === "reddit" && !link.id && !/\/s\/[^/]/.test(token)) continue;
    if (jobs.some(j => j.key === link.key)) { dupes[link.platform] = (dupes[link.platform] || 0) + 1; continue; }
    jobs.push(newJob(link));
    by[link.platform] = (by[link.platform] || 0) + 1;
  }
  saveJobs(true);
  if (by.reddit) countReddit();
  return { by, dupes };
}

async function removeJobs(test) {
  const gone = jobs.filter(test);
  for (const j of gone) if (active.has(j)) await stopCtx(active.get(j));
  jobs = jobs.filter(j => !gone.includes(j));
  await chrome.storage.local.remove(gone.map(j => "d:" + storeKey(j)));
  saveJobs(true);
  return { removed: gone.length };
}

async function start(p) {
  if (!GRABBERS.includes(p)) return { error: "Unknown platform" };
  for (const j of jobs) if (j.platform === p && j.status === "login") Object.assign(j, { status: "waiting", error: "" });
  saveJobs(true);
  const mine = jobs.filter(j => j.platform === p);
  if (!mine.some(runnable)) {
    await setPlatform(p, { message: mine.length ? "Nothing waiting. Use ↻ on an item to grab it again." : "Add some links first.", login: false });
    return {};
  }
  await setPlatform(p, { on: true, message: "", login: false });
  startLanes();
  return {};
}

async function stop(p) {
  await setPlatform(p, { on: false, message: "Stopped. What each item got is kept; Grab all carries on from there.", login: false });
  await Promise.all([...active].filter(([j]) => j.platform === p).map(([, ctx]) => stopCtx(ctx)));
  return {};
}

async function stopCtx(ctx) {
  ctx.stopped = true;
  if (ctx.abort) ctx.abort();
  if (ctx.tabId) {
    try { await chrome.scripting.executeScript({ target: { tabId: ctx.tabId }, world: ctx.world, func: () => { window.__ctcStop = true; } }); } catch {}
  }
}

// ---------- running ----------

// YouTube needs no window, so it has its own lane ("api") and runs alongside the worker windows ("tab0", "tab1"...).
const runnable = j => (j.status === "waiting" || j.status === "partial") && !active.has(j);
const fits = (j, lane) => (lane === "api") === (j.platform === "youtube") && isOn(j.platform);
const nextJob = lane => jobs.find(j => runnable(j) && fits(j, lane) && !(j.retryAt > Date.now()));
const laterJob = lane => jobs.find(j => runnable(j) && fits(j, lane) && j.retryAt > Date.now());

function startLanes() {
  keepAlive(true);
  const names = ["api", ...Array.from({ length: Math.max(1, Math.min(3, Number(options.tabs) || 1)) }, (_, i) => "tab" + i)];
  for (const lane of names) {
    if (lanesUp.has(lane)) continue;
    lanesUp.add(lane);
    laneLoop(lane).catch(e => console.error(e)).finally(() => { lanesUp.delete(lane); if (!lanesUp.size) lanesDone(); });
  }
}

async function laneLoop(lane) {
  while (run.platforms.length) {
    const job = nextJob(lane);
    if (!job) {
      const later = laterJob(lane);
      if (!later) return;
      await sleep(Math.min(60000, later.retryAt - Date.now() + 200));
      continue;
    }
    await runJob(job, lane);
    if (lane !== "api" && nextJob(lane))
      await sleep(rand(options.pauseMin, Math.max(options.pauseMin, options.pauseMax)) * 1000);
  }
}

function lanesDone() {
  keepAlive(false);
  if (run.platforms.some(p => jobs.some(j => j.platform === p && runnable(j)))) return startLanes(); // started again meanwhile
  for (const p of run.platforms) checkDone(p);
  if (!run.platforms.length) closeWorkers();
}

// A platform whose links have all been tried is finished: its run turns off with a tally.
function checkDone(p) {
  if (!isOn(p)) return;
  const mine = jobs.filter(j => j.platform === p);
  if (mine.some(j => active.has(j) || runnable(j))) return;
  const count = s => mine.filter(j => j.status === s).length;
  const tally = [["done", "done"], ["partial", "partial"], ["failed", "failed"], ["login", "need a login"]]
    .filter(([s]) => count(s)).map(([s, w]) => `${count(s)} ${w}`).join(", ");
  setPlatform(p, { on: false, message: `Finished: ${tally || "nothing to do"}.` });
}

async function runJob(job, lane) {
  const ctx = { job, lane, stopped: false, tabId: null, world: "ISOLATED" };
  active.set(job, ctx);
  patchJob(job, { status: "running", progress: "Starting", error: "", retryAt: 0 });
  let timer;
  try {
    if (lane !== "api") ctx.tabId = await workerTab(lane);
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(fail(`Timed out after ${options.timeoutMin} min`, { timeout: true })), options.timeoutMin * 60000);
    });
    const result = await Promise.race([ENGINES[job.platform](job, ctx), timeout]);
    patchJob(job, { status: ctx.stopped ? "partial" : "done", progress: "", note: (result && result.note) || "", attempts: 0 });
  } catch (e) {
    if (!e.ctc) console.error(e);
    if (e.duplicate) { jobs = jobs.filter(j => j !== job); saveJobs(true); }
    else if (e.timeout) {
      await stopCtx(ctx);
      patchJob(job, { status: "failed", progress: "", error: e.message + (job.items ? "; what it got is kept" : "") });
    } else if (ctx.stopped || e.stopped) {
      patchJob(job, { status: job.items ? "partial" : "waiting", progress: "" });
    } else if (e.login) {
      // Only this platform waits; the others carry on.
      patchJob(job, { status: "login", progress: "", error: e.message });
      await setPlatform(job.platform, { on: false, message: e.message, login: true });
    } else if (e.transient && job.attempts < options.retries) {
      const attempts = job.attempts + 1;
      patchJob(job, { status: "waiting", progress: "", attempts, error: `${e.message}; trying again (${attempts} of ${options.retries})`, retryAt: Date.now() + (e.wait || 20000) * attempts });
    } else {
      patchJob(job, { status: "failed", progress: "", error: e.message });
    }
  } finally {
    clearTimeout(timer);
    active.delete(job);
    saveJobs(true);
    checkDone(job.platform);
  }
}

// Chrome stops an idle service worker after 30 seconds; calling an extension API now and then keeps it going while
// a run is on. If it is stopped anyway, the alarm below starts the run again.
let keepTimer = null;
function keepAlive(on) {
  if (on && !keepTimer) keepTimer = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  if (!on && keepTimer) { clearInterval(keepTimer); keepTimer = null; }
}
chrome.alarms.create("ctc-watchdog", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(async a => {
  if (a.name !== "ctc-watchdog") return;
  await ready;
  if (run.platforms.length && !lanesUp.size) startLanes();
  checkForUpdate();
});

// ---------- the worker window ----------

// Each tab lane has its own window, so its page counts as visible and isn't slowed down like a background tab.
// One at a time, so two lanes starting together don't each overwrite the other's record of its window.
function workerTab(lane) {
  const next = workerQueue.then(() => openWorkerTab(lane));
  workerQueue = next.catch(() => {});
  return next;
}

// Every window it opens is also listed in "workerWindows", so closing them can't miss one.
async function openWorkerTab(lane) {
  const { workers = {}, workerWindows = [] } = await chrome.storage.session.get(["workers", "workerWindows"]);
  const w = workers[lane];
  if (w) { try { await chrome.tabs.get(w.tabId); return w.tabId; } catch {} }
  const win = await chrome.windows.create({ url: chrome.runtime.getURL("worker.html"), focused: false, type: "normal", width: 1100, height: 860 });
  if (options.window === "minimized") await chrome.windows.update(win.id, { state: "minimized" });
  workers[lane] = { windowId: win.id, tabId: win.tabs[0].id };
  await chrome.storage.session.set({ workers, workerWindows: [...workerWindows, win.id] });
  await sleep(500);
  return workers[lane].tabId;
}

async function showWorker() {
  const { workers = {} } = await chrome.storage.session.get("workers");
  const w = Object.values(workers)[0];
  if (!w) return { error: "The worker window isn't open." };
  try { await chrome.windows.update(w.windowId, { focused: true, state: "normal" }); return {}; }
  catch { return { error: "The worker window isn't open." }; }
}

// Queued with opening, so a window being opened right now is closed too, not left behind.
function closeWorkers() {
  const next = workerQueue.then(async () => {
    const { workers = {}, workerWindows = [] } = await chrome.storage.session.get(["workers", "workerWindows"]);
    const ids = new Set([...workerWindows, ...Object.values(workers).map(w => w.windowId)]);
    for (const id of ids) { try { await chrome.windows.remove(id); } catch {} }
    await chrome.storage.session.set({ workers: {}, workerWindows: [] });
  });
  workerQueue = next.catch(() => {});
  return next;
}

function live(ctx) { if (ctx.stopped) throw fail("Stopped", { stopped: true }); }

// Loads url in the job's tab and waits for it to finish loading. Returns the address it landed on (after redirects).
async function nav(ctx, url) {
  live(ctx);
  const tabId = ctx.tabId;
  const landed = await new Promise((resolve, reject) => {
    let started = false;
    const timers = [];
    const done = (err, u) => {
      timers.forEach(clearTimeout);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      err ? reject(err) : resolve(u);
    };
    const onUpdated = (id, info, tab) => {
      if (id !== tabId) return;
      if (info.status === "loading") started = true;
      if (info.status === "complete" && started) done(null, tab.url || url);
    };
    const onRemoved = id => { if (id === tabId) done(fail("The worker window was closed", { transient: true })); };
    const settled = async () => { try { const t = await chrome.tabs.get(tabId); if (t.status === "complete") return t.url; } catch {} return null; };
    // Only the address's #part changed: there is no new page to wait for.
    timers.push(setTimeout(async () => { const u = !started && await settled(); if (u && u.split("#")[0] === url.split("#")[0]) done(null, u); }, 3000));
    timers.push(setTimeout(async () => { const u = await settled(); u ? done(null, u) : done(fail("The page didn't load", { transient: true })); }, 45000));
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.update(tabId, { url }).catch(e => done(fail(e.message, { transient: true })));
  });
  live(ctx);
  return landed;
}

// Runs one of the engines.js functions in the job's tab, copying its progress line onto the job meanwhile.
async function exec(ctx, func, args = []) {
  live(ctx);
  const target = { tabId: ctx.tabId }, world = ctx.world;
  // The page answers the progress check every 1.5 s while it works. If it stops answering for 90 s, it has hung:
  // give up on this attempt (the link is retried) rather than wait for the item's time limit.
  let answered = Date.now(), stalled;
  const hung = new Promise((_, reject) => { stalled = reject; });
  const poll = setInterval(async () => {
    if (Date.now() - answered > 90000) return stalled(fail("The page stopped responding", { transient: true }));
    try {
      const [r] = await chrome.scripting.executeScript({ target, world, func: () => window.__ctcProgress || "" });
      answered = Date.now();
      if (r && r.result && !ctx.stopped) patchJob(ctx.job, { progress: r.result });
    } catch {}
  }, 1500);
  try {
    const [r] = await Promise.race([chrome.scripting.executeScript({ target, world, func, args }), hung]);
    if (!r) throw fail("The page closed while it was being read", { transient: true });
    return r.result;
  } catch (e) {
    if (e.ctc) throw e;
    throw fail(/Cannot access|error page/i.test(e.message) ? "The page didn't open (offline, or the site blocked it)" : "The page changed while it was being read", { transient: true });
  } finally {
    clearInterval(poll);
  }
}

// Short and share links (amzn.to, vm.tiktok.com, reddit.com/r/x/s/...): open them and adopt the link they land on.
async function resolveShort(job, ctx) {
  patchJob(job, { progress: "Opening the short link" });
  let landed = await nav(ctx, job.raw);
  let link = parseLinkFor(landed, job.platform);
  if ((!link || !link.id) && (job.platform === "amazon" || job.platform === "assets")) {
    const p = await exec(ctx, amazonProbe);
    if (p.signin) throw fail("Amazon wants you to sign in. Use Open sign-in page to log in, then press Resume.", { login: true });
    if (p.asin) link = parseLinkFor(`https://www.${p.host}/dp/${p.asin}`, job.platform);
  }
  if (!link || link.platform !== job.platform || !link.id) throw fail("Couldn't tell what that link points to. Open it and paste the full address instead.");
  if (jobs.some(j => j !== job && j.key === link.key)) throw fail("Same as another link in the list", { duplicate: true });
  Object.assign(job, { key: link.key, id: link.id, url: link.url, label: link.label, host: hostOf(link) || job.host,
    user: link.platform === "tiktok" ? tiktokLink(link.raw)?.user || "" : "" });
  saveJobs(true);
  if (job.platform === "reddit") countReddit();
}

// ---------- engines, one per platform ----------

async function runYouTube(job, ctx) {
  const key = storeKey(job);
  const ac = new AbortController();
  ctx.abort = () => ac.abort();
  let t = null, lastSave = 0;
  try {
    await ytFetchVideo(fetch, job.id, options.youtube.key || YT_API_KEY, {
      signal: ac.signal,
      onThread: x => { t = x; },
      onProgress: x => {
        patchJob(job, { progress: `${plural(x.comments.size, "comment")}${x.video.commentCount !== "" ? ` of ~${Number(x.video.commentCount).toLocaleString()}` : ""}` });
        if (Date.now() - lastSave > 3000) { lastSave = Date.now(); saveThread(job, key, x); }
      },
    });
  } catch (e) {
    await saveThread(job, key, t);
    if (e.name === "AbortError") throw fail("Stopped", { stopped: true });
    if (e.fatal) { await setPlatform("youtube", { on: false, message: e.message }); throw fail(e.message); }
    throw fail(e.message, { transient: !e.reason || /backendError|internalError/.test(e.reason) });
  }
  await saveThread(job, key, t);
  return { note: t.note || "" };
}

async function runReddit(job, ctx) {
  if (!job.id) await resolveShort(job, ctx);
  const key = storeKey(job);
  await nav(ctx, job.url);
  const [first] = await exec(ctx, redditFetch, [[job.url]]);
  if (!first || first.error) {
    const why = first && first.error;
    if (why === "rate" || why === "network") throw fail(why === "rate" ? "Reddit is limiting requests" : "Couldn't reach Reddit", { transient: true, wait: 60000 });
    if (why === "refused") throw fail("Reddit refused: log in to Reddit in this browser, or the subreddit is private");
    if (why === "not found") throw fail("Thread not found (deleted, or a wrong link)");
    throw fail("Reddit didn't send the thread. Log in to Reddit in this browser, then retry.");
  }
  const store = await storeWith(key);
  let t = addThread(store, first.data);
  t.platform = "reddit";
  await saveThread(job, key, t);

  // "Load more" stubs: fetch hidden comments 100 at a time with morechildren; if Reddit won't, use each comment's own page.
  let note = "", budget = options.reddit.more ? Number(options.reddit.moreMax) || 0 : 0, batches = true;
  const tried = new Set();
  while (budget > 0 && !ctx.stopped) {
    const miss = redditMissing(t), urls = [];
    if (batches) {
      const ids = miss.ids.filter(id => !tried.has(id));
      ids.forEach(id => tried.add(id));
      for (let i = 0; i < ids.length; i += 100)
        urls.push(`https://www.reddit.com/api/morechildren.json?api_type=json&raw_json=1&limit_children=false&link_id=${t.post.name}&children=${ids.slice(i, i + 100).join(",")}`);
      urls.push(...miss.links);
    } else urls.push(...openGaps(t).links);
    const todo = urls.filter(u => !tried.has(u)).slice(0, budget);
    if (!todo.length) break;
    todo.forEach(u => tried.add(u));
    budget -= todo.length;
    const pages = await exec(ctx, redditFetch, [todo]);
    let moreFailed = 0, moreTried = 0;
    for (const p of pages) {
      const isMore = p.url.includes("/api/morechildren");
      if (isMore) moreTried++;
      if (p.error) { if (isMore) moreFailed++; continue; }
      if (p.things) addThread(store, [{ data: { children: [{ kind: "t3", data: t.post }] } }, { data: { children: p.things } }]);
      else if (p.data) { try { addThread(store, p.data); } catch {} }
    }
    t = store.get(key);
    await saveThread(job, key, t);
    if (pages.some(p => p.error === "rate")) { note = "Reddit limited requests; some hidden comments not loaded"; break; }
    if (moreTried && moreFailed === moreTried) batches = false;
  }
  const left = openGaps(t).missing;
  if (!note && left) note = `~${left.toLocaleString()} hidden comments not loaded`;
  return { note };
}

// Amazon and Amazon Assets: each star level's review list, up to "per" reviews each. Amazon Assets can ask for only the
// reviews with photos or videos, and read each list twice (most helpful, then newest) to find more of them.
async function runAmazon(job, ctx) {
  if (!job.id) await resolveShort(job, ctx);
  const assets = job.platform === "assets";
  const o = assets ? options.assets : options.amazon, key = storeKey(job), host = job.host || "amazon.com";
  const per = Math.min(Number(o.per) || 100, 100);
  const store = await storeWith(key), report = [];
  const signin = () => fail("Amazon wants you to sign in. Use Open sign-in page to log in, then press Resume.", { login: true });
  const sorts = assets && o.newest ? ["helpful", "recent"] : ["helpful"];
  const media = assets && o.media ? "media_reviews_only" : "all_contents";
  for (const sort of sorts) for (const s of o.stars) {
    if (ctx.stopped) break;
    const [value, star] = STAR_LISTS[s], label = sort === "recent" ? `${star} newest` : star;
    patchJob(job, { progress: `${label}: opening` });
    const landed = await nav(ctx, `https://www.${host}/product-reviews/${job.id}/?ie=UTF8&reviewerType=all_reviews&filterByStar=${value}` +
      (assets ? `&mediaType=${media}&sortBy=${sort}` : "") + `#ctc=${job.id}`);
    if (/\/ap\/signin/.test(landed)) throw signin();
    const res = await exec(ctx, amazonStar, [s, label, per, value]);
    if (res.signin) throw signin();
    if (res.captcha) throw fail("Amazon is showing a CAPTCHA. Use Open sign-in page to solve it, then press Resume.", { login: true });
    // Media only: Amazon may ignore the filter, so reviews without a photo or video are dropped here too.
    const reviews = assets && o.media ? res.reviews.filter(r => (r.images || []).length || (r.videos || []).length) : res.reviews;
    const before = store.get(key)?.reviews.size || 0;
    addAmazon(store, { source: AMZ_SOURCE, product: res.product, reviews }, key);
    await saveThread(job, key, store.get(key));
    const added = store.get(key).reviews.size - before;
    report.push(`${label} ${sort === "recent" ? `+${added}` : reviews.length}${res.note ? ` (${res.note})` : ""}`);
    patchJob(job, { note: report.join(" · ") });
    if (!ctx.stopped) await sleep(rand(1500, 3500));
  }
  const t = store.get(key);
  if (!ctx.stopped && (!t || !t.reviews.size))
    throw fail(assets && o.media ? "No reviews with photos or videos found. Make sure you're logged in to Amazon in this browser."
      : "No reviews found. Make sure you're logged in to Amazon in this browser.");
  return { note: report.join(" · ") };
}

async function runTikTok(job, ctx) {
  if (!job.id) await resolveShort(job, ctx);
  ctx.world = "MAIN";
  const o = options.tiktok, key = storeKey(job);
  await nav(ctx, job.url);
  await sleep(2500);
  const res = await exec(ctx, tiktokRun, [Number(o.max) || 0, o.replies !== false]);
  if (res.error) throw fail(res.error);
  const store = await storeWith(key);
  addTikTok(store, { source: TT_SOURCE, video: res.video, comments: res.comments }, key);
  await saveThread(job, key, store.get(key));
  if (!res.comments.length && !ctx.stopped) {
    if (Number(res.video.commentCount) === 0) return { note: "no comments" };
    throw fail("No comments found. Comments may be off, or log in to TikTok in this browser.");
  }
  return { note: res.method === "feed" ? "" : `read by scrolling${res.screen ? `; ${res.screen} without dates` : ""}` };
}

async function runTrustpilot(job, ctx) {
  const o = options.trustpilot, key = storeKey(job);
  const landed = await nav(ctx, job.url);
  if (!/\/review\//.test(landed)) throw fail("Trustpilot didn't open the company page. Use Open sign-in page to log in, then press Resume.", { login: true });
  const res = await exec(ctx, trustpilotRun, [o.stars, Number(o.per) || 0]);
  if (res.error) throw fail(res.error);
  const store = await storeWith(key);
  addTrustpilot(store, { source: TP_SOURCE, company: res.company, reviews: res.reviews }, key);
  await saveThread(job, key, store.get(key));
  patchJob(job, { note: res.report });
  if (res.blocked === "login") throw fail("Trustpilot wants you to log in for more. Use Open sign-in page to log in, then press Resume; new reviews merge in.", { login: true });
  if (res.blocked === "rate") throw fail("Trustpilot is limiting requests; what it got is kept", { transient: true, wait: 90000 });
  if (!res.reviews.length && !ctx.stopped) throw fail("No reviews found on that page.");
  return { note: res.report };
}

const ENGINES = { youtube: runYouTube, reddit: runReddit, amazon: runAmazon, assets: runAmazon, tiktok: runTikTok, trustpilot: runTrustpilot };

// ---------- opening the app ----------

async function openApp() {
  const url = chrome.runtime.getURL("app.html");
  const [tab] = await chrome.tabs.query({ url });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else await chrome.tabs.create({ url });
}
chrome.action.onClicked.addListener(openApp);
chrome.runtime.onInstalled.addListener(async d => {
  makeMenus();
  if (d.reason === "install") return openApp();
  // Reloaded into a newer version: reopen the app if it was open.
  const { updated } = await chrome.storage.local.get("updated");
  if (updated && updated.reopen) chrome.tabs.create({ url: updated.reopen, active: false });
});

// ---------- Reddit comment counts before grabbing ----------

// Asks Reddit for the title and comment count of every thread not counted yet, 100 threads per request, so each
// waiting thread (and the Reddit page's total) shows how many comments it has before it's grabbed.
let counting = null;
function countReddit() {
  if (!counting) counting = (async () => {
    try {
      for (;;) {
        const todo = jobs.filter(j => j.platform === "reddit" && j.id && !j.counted && !j.items).slice(0, 100);
        if (!todo.length) break;
        let found = new Map(), error = "";
        try {
          const res = await fetch(`https://www.reddit.com/by_id/${todo.map(j => "t3_" + j.id).join(",")}.json?raw_json=1`, { credentials: "include", headers: { Accept: "application/json" } });
          if (!res.ok) throw new Error(res.status === 429 ? "Reddit is limiting requests" : `Reddit answered ${res.status}`);
          const body = await res.json();
          found = new Map(((body.data && body.data.children) || []).map(c => [c.data.id, c.data]));
        } catch (e) { error = /limiting|answered/.test(e.message) ? e.message : "Couldn't reach Reddit"; }
        for (const j of todo) {
          const d = found.get(j.id);
          if (d) patchJob(j, { counted: true, countError: "", total: d.num_comments ?? "", title: j.title || d.title || "" });
          else patchJob(j, { counted: true, countError: error || "Thread not found (deleted, or a wrong link)" });
        }
        await sleep(500);
      }
    } finally { counting = null; saveJobs(true); }
  })();
  return counting.then(() => ({}));
}

// ---------- right-click menu ----------

const AMAZON_TLDS = ["com", "ca", "com.mx", "com.br", "co.uk", "ie", "de", "fr", "it", "es", "nl", "se", "pl", "com.be", "com.tr", "ae", "sa", "eg", "in", "co.jp", "sg", "com.au"];
const LINK_PATTERNS = [
  "*://*.reddit.com/*", "*://redd.it/*", "*://*.youtube.com/*", "*://youtu.be/*", "*://*.tiktok.com/*", "*://*.trustpilot.com/*",
  "*://amzn.to/*", "*://a.co/*", "*://amzn.eu/*", "*://amzn.asia/*", ...AMAZON_TLDS.map(t => `*://*.amazon.${t}/*`),
];

function makeMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "ctc-link", title: "Add link to Comments to CSV", contexts: ["link"], targetUrlPatterns: LINK_PATTERNS });
    chrome.contextMenus.create({ id: "ctc-page", title: "Add this page to Comments to CSV", contexts: ["page"], documentUrlPatterns: LINK_PATTERNS });
    chrome.contextMenus.create({ id: "ctc-all", title: "Add all supported links on this page", contexts: ["page"] });
  });
}

chrome.contextMenus.onClicked.addListener((info, tab) => onMenu(info, tab));
async function onMenu(info, tab) {
  await ready;
  let text = info.menuItemId === "ctc-link" ? info.linkUrl : info.menuItemId === "ctc-page" ? info.pageUrl : "";
  if (info.menuItemId === "ctc-all") {
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => [...document.querySelectorAll("a[href]")].map(a => a.href) });
      text = (r && r.result || []).join(" ");
    } catch { return flash("!", "Couldn't read the links on this page."); }
  }
  const r = addLinks(text || "");
  const added = Object.values(r.by).reduce((a, b) => a + b, 0), dupes = Object.values(r.dupes).reduce((a, b) => a + b, 0);
  const by = Object.entries(r.by).map(([p, n]) => `${n} ${NAMES[p]}`).join(", ");
  flash(added ? "+" + added : dupes ? "0" : "!", added ? `Added ${plural(added, "link")} (${by})` : dupes ? "Already in the list" : "No supported links there");
  return r;
}

// Shows the result on the toolbar icon for a few seconds.
let flashTimer = 0;
function flash(text, title) {
  chrome.action.setBadgeBackgroundColor({ color: text.startsWith("+") ? "#13804a" : "#646a74" });
  chrome.action.setBadgeText({ text });
  chrome.action.setTitle({ title: `Comments to CSV: ${title}` });
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { chrome.action.setBadgeText({ text: "" }); chrome.action.setTitle({ title: "Comments to CSV" }); }, 4000);
}

// ---------- updating itself ----------

// An unpacked extension doesn't update itself, but its files are read from its folder. When the folder holds another
// version (you pulled from GitHub, or the update task in tools/ did), reload into it once nothing is being grabbed.
async function checkForUpdate() {
  try {
    const disk = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
    const now = chrome.runtime.getManifest().version;
    if (!disk.version || disk.version === now || run.platforms.length || active.size) return;
    // Each version is tried once, so a reload that didn't take can't turn into a reload every minute.
    const { updateTried } = await chrome.storage.local.get("updateTried");
    if (updateTried === disk.version) return;
    const [app] = await chrome.tabs.query({ url: chrome.runtime.getURL("app.html") + "*" });
    await chrome.storage.local.set({ updateTried: disk.version, updated: { from: now, to: disk.version, reopen: app ? app.url : "" } });
    chrome.runtime.reload();
  } catch {}
}

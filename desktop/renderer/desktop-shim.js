// The chrome.* APIs the extension's code uses, rebuilt on the desktop app's bridge (preload.js). Loaded first in the
// app page and the engine page, so app.js and background.js run unchanged.
(function () {
  const B = window.ctcBridge;
  const event = () => {
    const fs = [];
    return { fs, addListener: f => fs.push(f), removeListener: f => { const i = fs.indexOf(f); if (i >= 0) fs.splice(i, 1); }, hasListener: f => fs.includes(f) };
  };
  const onStorage = event(), onMessage = event(), onUpdated = event(), onRemoved = event(), onAlarm = event(), none = event();
  B.onStorage((ch, a) => onStorage.fs.slice().forEach(f => { try { f(ch, a); } catch (e) { console.error(e); } }));
  B.onTabUpdated((id, info, tab) => onUpdated.fs.slice().forEach(f => f(id, info, tab)));
  B.onTabRemoved(id => onRemoved.fs.slice().forEach(f => f(id)));
  B.onMessage((id, msg) => {
    let done = false;
    const reply = r => { if (!done) { done = true; B.reply(id, r === undefined ? {} : r); } };
    let async = false;
    for (const f of onMessage.fs) if (f(msg, {}, reply) === true) async = true;
    if (!async) reply({});
  });
  const area = a => ({ get: k => B.storageGet(a, k === undefined ? null : k), set: o => B.storageSet(a, o), remove: k => B.storageRemove(a, k) });
  const alarms = {};
  const chrome = {
    storage: { local: area("local"), session: area("session"), onChanged: onStorage },
    runtime: {
      sendMessage: m => B.send(m),
      onMessage,
      onInstalled: none,
      getURL: p => "ctc://app/" + String(p).replace(/^\//, ""),
      getManifest: () => ({ version: B.extVersion }),
      getPlatformInfo: async () => ({ os: "desktop" }),
      reload: () => {},
    },
    scripting: {
      executeScript: async ({ target, world, func, args }) => [{ result: await B.exec(target.tabId, world || "ISOLATED", func.toString(), args || []) }],
    },
    windows: { create: o => B.winCreate(o), update: (id, o) => B.winUpdate(id, o), remove: id => B.winRemove(id) },
    tabs: {
      get: id => B.tabGet(id), update: (id, o) => B.tabUpdate(id, o), create: o => B.tabCreate(o), query: async () => [],
      onUpdated, onRemoved,
    },
    downloads: {
      download: async ({ url, filename }) => B.save(filename, new Uint8Array(await (await fetch(url)).arrayBuffer())),
    },
    alarms: {
      create: (name, o = {}) => { clearInterval(alarms[name]); alarms[name] = setInterval(() => onAlarm.fs.forEach(f => f({ name })), (o.periodInMinutes || 1) * 60000); },
      onAlarm,
    },
    action: { onClicked: none, setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
    contextMenus: { removeAll: cb => cb && cb(), create() {}, onClicked: none },
  };
  try { delete window.chrome; } catch {}
  Object.defineProperty(window, "chrome", { value: chrome, configurable: true, writable: true });
  window.ctcIsDesktop = true;
  self.importScripts = () => {};
})();

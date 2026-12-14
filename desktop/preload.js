// Bridge between the app's pages (app page, engine) and the main process. The pages turn it into chrome.* with
// renderer/desktop-shim.js.
const { contextBridge, ipcRenderer } = require("electron");
const arg = k => (process.argv.find(a => a.startsWith(`--${k}=`)) || "").split("=")[1] || "";
const invoke = (ch, ...a) => ipcRenderer.invoke(ch, ...a).catch(e => { throw new Error(String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); });

contextBridge.exposeInMainWorld("ctcBridge", {
  extVersion: arg("ctc-ext-version"),
  storageGet: (a, k) => invoke("ctc:storage-get", a, k),
  storageSet: (a, o) => invoke("ctc:storage-set", a, o),
  storageRemove: (a, k) => invoke("ctc:storage-remove", a, k),
  onStorage: f => ipcRenderer.on("ctc:storage", (e, ch, a) => f(ch, a)),
  send: m => invoke("ctc:send", m),
  onMessage: f => ipcRenderer.on("ctc:msg", (e, id, m) => f(id, m)),
  reply: (id, r) => ipcRenderer.send("ctc:reply", id, r),
  exec: (id, world, src, args) => invoke("ctc:exec", id, world, src, args),
  winCreate: o => invoke("ctc:win-create", o),
  winUpdate: (id, o) => invoke("ctc:win-update", id, o),
  winRemove: id => invoke("ctc:win-remove", id),
  tabGet: id => invoke("ctc:tab-get", id),
  tabUpdate: (id, o) => invoke("ctc:tab-update", id, o),
  tabCreate: o => invoke("ctc:tab-create", o),
  onTabUpdated: f => ipcRenderer.on("ctc:tab-updated", (e, id, info, tab) => f(id, info, tab)),
  onTabRemoved: f => ipcRenderer.on("ctc:tab-removed", (e, id) => f(id)),
  save: (name, bytes) => invoke("ctc:save", name, bytes),
});

contextBridge.exposeInMainWorld("ctcDesktop", {
  version: arg("ctc-version"),
  onUpdate: f => { ipcRenderer.on("ctc:update", (e, s) => f(s)); ipcRenderer.invoke("ctc:update-state").then(f); },
  checkUpdate: () => ipcRenderer.invoke("ctc:update-check"),
  installUpdate: () => ipcRenderer.invoke("ctc:update-install"),
  onLinksAdded: f => ipcRenderer.on("ctc:added", (e, r) => f(r)),
  linkCode: () => ipcRenderer.invoke("ctc:link-code"),
  identity: () => ipcRenderer.invoke("ctc:identity"),
  showExtension: () => ipcRenderer.invoke("ctc:show-extension"),
  onChrome: f => { ipcRenderer.on("ctc:chrome", (e, s) => f(s)); ipcRenderer.invoke("ctc:chrome-state").then(f); },
});

// The connection between the Chrome extension and the VOC desktop app. The app listens on 127.0.0.1 only and answers
// only Chrome extensions carrying its code (VOC → Settings → Chrome). Once paired, the extension shows the app's list
// and its buttons drive the app: one list, grabbed in the app. VOC_LINK.api is the protocol version: the two sides
// work together only when it matches, otherwise both say which one needs updating.
const VOC_LINK = { port: 47613, api: 1 };

const linkError = (message, link) => Object.assign(new Error(message), { link });

// me: { id, version } of this extension install. port: only tests change it. Every call is a POST: Chrome sends the
// Origin header (which the app checks) only then.
function vocLink(code, me, port) {
  const base = `http://127.0.0.1:${port || VOC_LINK.port}`;
  const headers = { "content-type": "application/json", "x-voc-code": code, "x-voc-ext": `${me.version} ${me.id} ${VOC_LINK.api}` };
  const call = async (path, body) => {
    let res;
    try { res = await fetch(base + path, { method: "POST", headers, body: JSON.stringify(body || {}), cache: "no-store" }); }
    catch { throw linkError("VOC isn't open", "closed"); }
    if (res.status === 403) throw linkError("Wrong VOC code", "code");
    if (res.status === 409) throw linkError("Update needed", "update");
    if (!res.ok) throw linkError(`VOC answered ${res.status}`, "error");
    return res.json();
  };
  return {
    ping: () => call("/ping"),
    get: keys => call("/get", { keys: keys == null ? null : keys }),
    set: obj => call("/set", { obj }),
    remove: keys => call("/remove", { keys }),
    send: msg => call("/send", { msg }),
    open: url => call("/open", { url }),
    add: links => call("/add", { links }),
    // Calls onChange(changes) for each storage change in the app, in chrome.storage.onChanged's shape (grabbed data,
    // "d:" keys, come without their value: read them when needed). Resolves when the connection ends.
    async events(onChange, signal) {
      let res;
      try { res = await fetch(base + "/events", { method: "POST", headers, body: "{}", signal, cache: "no-store" }); }
      catch { throw linkError("VOC isn't open", "closed"); }
      if (!res.ok) throw linkError(res.status === 403 ? "Wrong VOC code" : `VOC answered ${res.status}`, res.status === 403 ? "code" : "error");
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += dec.decode(value, { stream: true });
        for (let i; (i = buf.indexOf("\n\n")) >= 0;) {
          const msg = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (msg.startsWith("data: ")) { try { onChange(JSON.parse(msg.slice(6))); } catch (e) { console.error(e); } }
        }
      }
    },
  };
}

// This extension install: its version and a short random ID, made once (shown on both sides to tell installs apart).
async function linkIdentity() {
  let { installId } = await chrome.storage.local.get("installId");
  if (!installId) { installId = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, "0")).join(""); await chrome.storage.local.set({ installId }); }
  return { id: installId, version: chrome.runtime.getManifest().version };
}
// The pairing: { code, port } in this extension's own storage (never synced to the app).
async function linkSettings() { const { appLink } = await chrome.storage.local.get("appLink"); return appLink && appLink.code ? appLink : null; }

if (typeof module !== "undefined") module.exports = { VOC_LINK, vocLink };

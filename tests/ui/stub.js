// Fake chrome.* and sample data for viewing app.html without the extension or the desktop app (tools/self-check.js).
// ?empty shows no links. One title is very long on purpose.
(function () {
  if (location.search.includes('empty')) { window.__empty = true; }
  const store = { options: undefined, jobs: window.__empty ? [] : [
    { key: "a1", platform: "amazon", id: "B0TEST0001", label: "amazon.com.au/dp/B0TEST0001", title: "Hydrating Face Cream 50ml", status: "done", items: 167, total: 2345, note: "5★ 100 · 4★ 25 · 3★ 12 · 2★ 0 · 1★ 30" },
    { key: "a2", platform: "amazon", id: "B0TEST0002", label: "amazon.com.au/dp/B0TEST0002", title: "Night Serum with an extremely long product title that keeps going: Hyaluronic Acid, Niacinamide, Vitamin C, Retinol, Peptides, Ceramides — Fragrance Free, Dermatologist Tested, 30ml / 1 fl oz (Pack of 2)", status: "running", items: 23, total: "", progress: "4★: 23 of 100 found" },
    { key: "a3", platform: "amazon", id: "B0TEST0003", label: "amazon.com.au/dp/B0TEST0003", title: "", status: "waiting", items: 0, total: "" },
    { key: "a4", platform: "amazon", id: "B0SIGNIN01", label: "amazon.com.au/dp/B0SIGNIN01", title: "Sunscreen SPF 50", status: "failed", items: 0, total: "", error: "Amazon wants you to sign in." },
    { key: "r1", platform: "reddit", id: "abc123", label: "reddit.com/r/test/abc123", title: "Which face cream actually works for dry skin?", status: "waiting", items: 0, total: 157, counted: true },
    { key: "t1", platform: "tiktok", id: "73", label: "tiktok.com/@brand/video/73", title: "", status: "done", items: 156, total: 160 },
  ], run: { platforms: ["amazon"], messages: {}, login: {} } };
  window.chrome = {
    storage: { local: { get: async k => { const o = {}; (Array.isArray(k) ? k : [k]).forEach(x => { if (store[x] !== undefined) o[x] = store[x]; }); return o; }, set: async o => Object.assign(store, o), remove: async () => {} }, onChanged: { addListener() {} } },
    runtime: { sendMessage: async () => ({}), getManifest: () => ({ version: "2.6.0" }) },
    downloads: { download: async () => {} }, tabs: { create: async () => {} },
  };
})();

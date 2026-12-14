// Renders the app page with sample data (tests/ui/stub.js) in the states and sizes the self-check skill looks at, and
// reports anything wider than the window. Screenshots go to tests/e2e/out/self-check/.
// Run: node tools/self-check.js   (uses the Playwright that comes with the environment)
const path = require("path"), fs = require("fs");
const { chromium } = require("playwright");
const ROOT = path.resolve(__dirname, ".."), OUT = path.join(ROOT, "tests", "e2e", "out", "self-check");
const SHOTS = [
  ["home", 1180, 820, "", ""], ["home-dark", 1180, 820, "", "", "dark"], ["home-empty", 1180, 820, "", "?empty"],
  ["home-narrow", 760, 820, "", ""], ["amazon", 1180, 900, "#amazon", ""], ["amazon-narrow", 760, 900, "#amazon", ""],
  ["amazon-wide", 1700, 900, "#amazon", ""], ["amazon-empty", 1180, 820, "#amazon", "?empty"], ["tiktok", 1180, 820, "#tiktok", ""],
];
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch();
  let problems = 0;
  for (const [name, w, h, hash, q, scheme] of SHOTS) {
    const p = await b.newPage({ viewport: { width: w, height: h }, colorScheme: scheme || "light" });
    p.on("pageerror", e => { problems++; console.log(`${name}: page error: ${e.message}`); });
    await p.addInitScript({ path: path.join(ROOT, "tests", "ui", "stub.js") });
    await p.goto("file://" + path.join(ROOT, "extension", "app.html") + q + hash);
    await p.waitForTimeout(400);
    await p.screenshot({ path: path.join(OUT, `${name}.png`) });
    const wide = await p.evaluate(() => [...document.querySelectorAll("body *")].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1; }).map(e => e.id || e.className));
    if (wide.length) { problems++; console.log(`${name}: wider than the window: ${wide.slice(0, 5).join(", ")}`); }
    await p.close();
  }
  // Interactions: settings views, the row menu, the note box.
  const p = await b.newPage({ viewport: { width: 1180, height: 900 } });
  await p.addInitScript({ path: path.join(ROOT, "tests", "ui", "stub.js") });
  await p.goto("file://" + path.join(ROOT, "extension", "app.html") + "#amazon");
  await p.waitForTimeout(300);
  await p.click("#list li .title", { button: "right" }); await p.screenshot({ path: path.join(OUT, "menu.png") }); await p.keyboard.press("Escape");
  await p.click("h1"); await p.keyboard.type("An idea"); await p.screenshot({ path: path.join(OUT, "capture.png") }); await p.keyboard.press("Escape");
  for (const v of ["settings", "notes", "changes"]) { await p.click("#settingsBtn"); await p.click(`[data-sheet="${v}"]`); await p.waitForTimeout(250); await p.screenshot({ path: path.join(OUT, `sheet-${v}.png`) }); await p.keyboard.press("Escape"); }
  await b.close();
  console.log(problems ? `${problems} problem(s)` : "No layout problems found.", "Screenshots:", OUT);
  process.exit(problems ? 1 : 0);
})();

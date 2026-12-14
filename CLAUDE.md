# VOC: working on this repo

VOC grabs comments and reviews (Reddit, YouTube, Amazon, TikTok, Trustpilot) into CSVs. It ships as a Windows desktop
app (main product) and a Chrome extension; both run the same UI and engine.

## Standing rules (the owner said these once; don't make them say it twice)
- **Push to main.** Commit and push every finished change straight to `main` (also push the session branch if one is
  required). A push to `main` is a release: nothing on a side branch reaches the owner.
- **Changelog.** Every user-visible change adds one short line to `extension/changes.json` (newest group first, under
  the current major.minor from `desktop/package.json`). It shows in Settings → Changes.
- **Read before UI work:** `DESIGN_SYSTEM.md` and `ROADMAP.md`. Update them when a release changes them.
- **No helper text.** Labels and data only; an explanation goes in a tooltip at most.
- **Controls hide until approached** (row ⋯ on hover) and stay visible while something is switched on.
- **One ⋯ menu plus right-click** instead of rows of buttons.
- **Show state, not instructions:** "Amazon · sign in", "Stopped", "4 done".
- **Never redraw under the user:** update rows in place; don't rebuild while a menu is open or a field is focused.
- **Never lose data:** removing grabbed data always asks first.
- **Before calling anything done:** run the `self-check` skill (`.claude/skills/self-check`), then the tests below.
  Say plainly what wasn't verified (e.g. "Windows installer not run on a real PC").

## Release
- A push to `main` touching `desktop/` or `extension/` runs `.github/workflows/desktop.yml` on Windows: version =
  major.minor from `desktop/package.json` + the build number (never bump the last part by hand; bump major.minor for a
  big release), builds the NSIS installer, publishes a GitHub Release with `latest.yml`. Installed apps check on start,
  every 30 minutes and on demand, download in the background and install on restart.
- The repo is private: builds carry a read-only token from the `UPDATE_TOKEN` Actions secret (`update-config.json`).
- Bump `version` in `extension/manifest.json` with every extension change (the extension's own self-update).

## Tests
`npm test` (unit), `npm run test:e2e` (extension), `xvfb-run -a npm run test:desktop` (desktop app),
`xvfb-run -a npm run test:link` (extension paired with the desktop app). The e2e flow is
shared: `tests/e2e/flow.js`; mock sites in `tests/e2e/mocks.js`. Add checks there with each feature.

## File map
- `extension/lib/core.js`: link parsing, row builders, `toCsv`, storage packing. Pure, unit-tested.
- `extension/lib/engines.js`: functions run inside site pages (one per platform). Self-contained (serialised).
- `extension/lib/options.js`: grab settings and defaults.
- `extension/lib/link.js`: the extension ↔ desktop app connection (client, protocol version `VOC_LINK.api`; bump it
  when the endpoints change). The app's side is the link server in `desktop/main.js`.
- `extension/background.js`: the engine: job queue, worker windows, runs, retries, sign-in pauses.
- `extension/app.html|js`, `styles.css`: the UI (Home, platform tabs, dock, Settings / Notes / Changes sheet, menus,
  note capture). `extension/changes.json`: the changelog.
- `desktop/main.js`: Electron main: `chrome.*` stand-ins over IPC, storage on disk, worker windows, updater.
  `desktop/preload.js` + `desktop/renderer/desktop-shim.js`: turn the bridge back into `chrome.*`.
  `desktop/renderer/engine.html`: runs `background.js` in a hidden window. `desktop/worker-preload.js`: TikTok capture.
- `tests/`: unit tests, e2e flow, mocks. `legacy/`, `parked/`: the original tool and the parked Prepare for AI.

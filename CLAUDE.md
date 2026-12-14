# Working on this repo

- Commit and push every finished change straight to `main` (also push the session branch if one is required).
  The owner installs and updates from `main`, so work that is only on a side branch never reaches them.
- A push to `main` that touches `desktop/` or `extension/` builds and publishes a new desktop version automatically
  (`.github/workflows/desktop.yml`, version 3.0.<run number>); installed apps update themselves from it.
- Bump `version` in `extension/manifest.json` with every extension change so the extension's self-update picks it up.
- The UI (`extension/app.*`) and the engine (`extension/background.js`, `extension/lib/`) are shared by the extension
  and the desktop app. Keep the UI minimal: no helper text or descriptions.
- Run `npm test`, `npm run test:e2e` and `xvfb-run -a npm run test:desktop` before pushing.

# VOC

Paste links from Reddit, YouTube, Amazon, TikTok and Trustpilot → **Grab all** → download a CSV per platform.
It comes as a **Windows desktop app** (recommended) and as a Chrome extension; both run the same code.

## Desktop app (Windows)

**Install**
1. Open the repo's **Releases** page on GitHub and download the newest `VOC-Setup-….exe`.
2. Run it. The first time, Windows may say "Windows protected your PC": click **More info → Run anyway**
   (the app isn't code-signed). It installs for you only and needs no admin rights.

**Sign in once.** Sites open inside the app, not in your browser. When Amazon (or TikTok, Reddit, Trustpilot) wants a
login, a banner appears: press **Sign in**, log in in the window that opens, close it, press **Resume**. The app
remembers the login.

**Updates are automatic.** Every push to `main` builds a new version (GitHub Actions → *Desktop app*). The app checks
every 30 minutes, downloads it in the background, then shows **Restart to update** in the top bar (it also installs by
itself the next time you close the app). **Settings → Updates → Check now** checks straight away.

**One-time setup so installed apps can update** (the repo is private, so the app needs a read-only key):
1. GitHub → your picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens →
   Generate new token**. Name it `VOC updates`, expiry as long as allowed (or none), **Repository access:
   Only select repositories → VOC**, **Permissions → Contents: Read-only**. Generate and copy it.
2. The repo → **Settings → Secrets and variables → Actions → New repository secret**: name `UPDATE_TOKEN`, paste the
   token, **Add secret**.
3. The repo → **Actions → Desktop app → Run workflow** (or push anything to `main`). Install the build this makes;
   from then on it updates itself. Builds made before the secret existed can't update: install the next one by hand once.
   When the token expires, make a new one, replace the secret, and install the next build by hand once.

## Chrome extension
The extension comes with the desktop app and updates with it.
1. In VOC: **Settings → Chrome → Show folder** (it also copies the folder's path).
2. In Chrome: open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked**, and choose
   that folder (paste the path into the folder picker's address bar).
3. Pair them: copy the **Code** from VOC → Settings → Chrome into the extension's Settings → VOC app → Code.

Without the desktop app: **Load unpacked** → the repo's `extension` folder.
2. Click the toolbar icon. Log in to Amazon (required), and ideally TikTok and Reddit, in Chrome.

It reloads itself when the folder holds a newer version; `powershell -ExecutionPolicy Bypass -File tools\auto-update.ps1`
pulls `main` from GitHub every few hours (`-Remove` turns it off).

## Use
- **Home**: paste any mix of links; each goes to its platform. A card per platform shows its links, how much it
  grabs, and progress. **Grab all** starts everything; **Download** saves one CSV per platform.
- **A platform's tab**: its links, **Grab all / Stop / Retry failed**, and right under the paste bar how much it grabs
  (Amazon and Trustpilot: reviews per star and which stars; TikTok: comments per video and replies; Reddit: hidden
  comments). Hover a link for ↻ (grab again) and × (remove).
- **The dock** at the bottom: file name (as-is on a tab, a prefix on Home: `skincare_reddit.csv`; blank gives
  `<platform>_<date>.csv`), Lean or Wide, and the row count. CSV columns are identical to `legacy/Comments_to_CSV.html`.
- **Settings** (top right): YouTube API key, Reddit extra requests, how many windows grab at once, pauses, time limit,
  retries, and (desktop) updates.
- **Chrome extension + VOC together**: copy the code from **VOC → Settings → Chrome** into the extension's
  **Settings → VOC app → Code**. They then share one list: links, settings, notes and progress show on both sides
  live, and grabs started from Chrome run in VOC (sign-in windows open in VOC too). The top bar shows the link on both
  sides: **VOC 3.2.x #1a2b** in Chrome, **Chrome** in VOC (Settings shows the extension's version and #ID). If their
  versions don't work together, both say which one to update. VOC must be open; when it closes, Chrome says
  **VOC isn't open** and reconnects when it's back. Right-clicked links (**Add link to VOC**) go to VOC's list.
- **Notes**: press **Ctrl+K**, or just start typing, to jot an idea; **Settings → Notes → Send** turns them into a GitHub
  issue. **Settings → Changes** lists what changed in each version.
- Prepare for AI is parked in `parked/prepare-for-ai/`.

## Layout
- `extension/lib/core.js`: link parsing, row builders, `toCsv` (lifted unchanged from the original tool), storage packing.
- `extension/lib/engines.js`: code run inside the site pages (the old bookmarklet grabbers).
- `extension/background.js`: the engine: job queue, worker windows, per-platform runs, retries, pause/resume, logins.
- `extension/app.*`: the app page (Home, platform tabs, settings), shared by the extension and the desktop app.
- `desktop/`: the Electron app. `main.js` provides the `chrome.*` APIs the shared code uses (`renderer/desktop-shim.js`
  turns them back into `chrome.*`), runs `background.js` in a hidden window, opens sites in windows that share one
  logged-in session, saves CSVs to Downloads, and updates itself (`electron-updater`, GitHub Releases).
- `.github/workflows/desktop.yml`: builds and publishes the Windows installer on every push to `main`.

## Tests
```
npm install && (cd desktop && npm install)
npm test              # unit tests (shared code)
npm run test:e2e      # the extension in Chrome for Testing against local mock sites (add -- --headed to watch)
npm run test:desktop  # the desktop app against the same mocks (on Linux without a display: xvfb-run -a npm run test:desktop)
npm run test:link     # the extension and the desktop app together (xvfb-run -a on Linux)
npm run test:update   # the extension's self-update
```
Run the desktop app from source: `cd desktop && npm start`.

## Known risks
- Engines were verified against **mock** sites built to match the selectors/endpoints the bookmarklets used; the real
  sites may need selector or endpoint tweaks on first use. Reddit hidden comments use `/api/morechildren` and fall back
  to per-comment pages if Reddit refuses.
- Extension only: TikTok's scroll fallback needs the worker window to render; if TikTok grabs come back short, keep it
  visible. The desktop app keeps its windows rendering when they're covered or minimised.
- Amazon moved reviews to a new page (`/portal/customer-reviews/`, Dec 2026). The engine reads that page's built-in
  review data and follows its next-page address, and falls back to clicking **Load more reviews** if that stops working;
  the old page layout is still supported for marketplaces that haven't switched.
- Amazon caps lists at 100 reviews per star filter. Scraping is against these sites' terms: keep volumes modest.
- The YouTube key is built in as a default (change it in Settings); anyone with a copy of the app can use it. The update
  token is built into the desktop app too: it can only read this repo, which the app's own files already contain.

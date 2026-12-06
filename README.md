# Comments to CSV (Chrome extension)

Paste links from Reddit, YouTube, Amazon, TikTok, Trustpilot and Ulta → **Grab all** → walk away → download a CSV per platform.

## Install (Chrome or Edge)
1. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**.
2. **Load unpacked** → choose the `extension` folder.
3. Click the toolbar icon to open the app. Be logged in to Amazon (required), and ideally TikTok and Reddit, in this browser.

**Updates:** the extension checks its folder every minute and reloads itself when the files there are a newer version
(bump `version` in `extension/manifest.json` with each change), once nothing is being grabbed. To pull new versions
from GitHub automatically, run once: `powershell -ExecutionPolicy Bypass -File toolsuto-update.ps1` (add `-Remove` to
turn it off). Grabbed data is kept across updates.

## Use
- **Menu**: **Universal** (every platform at once) or one platform on its own. Pasting a list on the menu opens Universal.
- **Universal**: paste any mix of links; they're grouped by platform. **Grab all** starts every platform, **Download**
  saves one CSV per platform. Settings for every platform sit in one collapsible row.
- **A platform's page**: only that platform's links, its **Grab all** / **Stop** / **Retry failed**, its settings in a
  collapsible row, and its own CSV. Links for other platforms pasted here are filed under their own platform.
- Platforms run side by side and each finishes, stops or waits for a login on its own. Amazon, TikTok, Trustpilot,
  Ulta and Reddit open in a separate *worker window* logged in as you; YouTube uses the API. Closing the page doesn't stop a run.
  If a site wants a login or CAPTCHA, that platform pauses: deal with it in the worker window, then **Resume**.
- **Right-click** any supported link and choose **Add link to Comments to CSV**, or on any page **Add all supported
  links on this page** (on a Reddit search page that adds every thread, skipping subreddit and user links). The toolbar
  icon briefly shows how many were added.
- **Reddit comment counts before grabbing**: added threads show their title and comment count straight away
  ("~157 comments · waiting"), and the Reddit page shows the total ("Reddit reports about 1,234 comments in 12 threads").
- CSVs: Lean or Wide, identical columns to `legacy/Comments_to_CSV.html`. Type a **File name** at the top of the page
  (used as-is on a platform's page, as a prefix in Universal: `skincare_reddit.csv`); blank gives
  `<platform>_<date>.csv`. The Download button shows how many rows the CSV will have.
- Prepare for AI (filtering for an LLM chat) is parked in `parked/prepare-for-ai/`; see its README to bring it back.

## Layout
- `extension/lib/core.js`: link parsing, row builders, `toCsv` (lifted unchanged from the original tool) + storage packing (and the combined layout the parked Prepare for AI uses).
- `extension/lib/engines.js`: code run inside the worker tab (the old bookmarklet grabbers without overlay/clipboard).
- `extension/background.js`: job queue, worker windows, per-platform engines, retries, pause/resume, login detection.
- `extension/app.*`: the menu, Universal and platform pages.

## Tests
```
npm install
npm test            # unit tests (shared code)
npm run test:e2e    # loads the extension in Chrome for Testing against local mock sites (add -- --headed to watch)
npm run test:update # the self-update: raises the version on disk and checks it reloads
```

## Known risks
- Engines were verified against **mock** sites built to match the selectors/endpoints the bookmarklets used; the real
  sites may need selector or endpoint tweaks on first use. Reddit hidden comments use `/api/morechildren` and fall back
  to per-comment pages if Reddit refuses.
- TikTok's scroll fallback needs the worker window to render; if TikTok grabs come back short, keep it visible.
- Ulta: reviews come from PowerReviews, read with the address Ulta's own review widget uses (seen when the page loads
  its reviews, or found in the page's config). If Ulta changes how its page loads reviews, this is the part to check.
  **Reviews** in Ulta's settings caps how many are read per product, newest first (default 1,000; blank for all).
- Amazon caps lists at 100 reviews per star filter. Scraping is against these sites' terms: keep volumes modest.
- The YouTube key is built in as a default (change it in Grab settings); anyone with a copy of the extension can use it.

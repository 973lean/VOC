# Comments to CSV (Chrome extension)

Paste links from Reddit, YouTube, Amazon, TikTok and Trustpilot → **Grab all** → walk away → download a CSV per platform.

## Install (Chrome or Edge)
1. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**.
2. **Load unpacked** → choose the `extension` folder.
3. Click the toolbar icon to open the app. Be logged in to Amazon (required), and ideally TikTok and Reddit, in this browser.

Update: replace the folder, then click **Reload** on the extension card. Grabbed data is kept.

## Use
- **Menu**: **Universal** (every platform at once) or one platform on its own. Pasting a list on the menu opens Universal.
- **Universal**: paste any mix of links; they're grouped by platform. **Grab all** starts every platform, **Download**
  saves one CSV per platform. Settings for every platform sit in one collapsible row.
- **A platform's page**: only that platform's links, its **Grab all** / **Stop** / **Retry failed**, its settings in a
  collapsible row, and its own CSV. Links for other platforms pasted here are filed under their own platform.
- Platforms run side by side and each finishes, stops or waits for a login on its own. Amazon, TikTok, Trustpilot and
  Reddit open in a separate *worker window* logged in as you; YouTube uses the API. Closing the page doesn't stop a run.
  If a site wants a login or CAPTCHA, that platform pauses: deal with it in the worker window, then **Resume**.
- CSVs: `<platform>_<date>.csv`, or `<name>_<platform>_<date>.csv` if you type a name in **Name this scrape** (remembered per page), Lean or Wide, identical columns to `legacy/Comments_to_CSV.html`.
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
```

## Known risks
- Engines were verified against **mock** sites built to match the selectors/endpoints the bookmarklets used; the real
  sites may need selector or endpoint tweaks on first use. Reddit hidden comments use `/api/morechildren` and fall back
  to per-comment pages if Reddit refuses.
- TikTok's scroll fallback needs the worker window to render; if TikTok grabs come back short, keep it visible.
- Amazon caps lists at 100 reviews per star filter. Scraping is against these sites' terms: keep volumes modest.
- The YouTube key is built in as a default (change it in Grab settings); anyone with a copy of the extension can use it.

# Comments to CSV (Chrome extension)

Paste links from Reddit, YouTube, Amazon, TikTok and Trustpilot → **Grab all** → walk away → download a CSV per platform.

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
- Platforms run side by side and each finishes, stops or waits for a login on its own. Amazon, TikTok, Trustpilot and
  Reddit open in a separate *worker window* logged in as you; YouTube uses the API. Closing the page doesn't stop a run.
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

## Amazon Assets Downloader
The last card on the menu. Paste Amazon product links → **Grab all** (logged in to Amazon) → then:
- **What it grabs**: each star level's reviews, by default only the ones with customer photos or videos, read twice (most
  helpful, then newest) to get past Amazon's 100-per-list cap. Photos are taken full size; videos as `.mp4`, or joined
  from Amazon's streamed pieces (`.m3u8`) into one file.
- **Download everything** → `Downloads/<Folder>/<Product (ASIN)>/` with `photos/`, `videos/` (named like
  `5star_R1ABC_1.jpg`, so they sort by rating), `product.jpg`, `reviews.csv` and `reviews.md` (the whole page with the
  photos; zip the folder and use Notion's **Import > Markdown** to bring it in).
- **Send to Notion** → one page per product under the page you choose: product details, a 3-across photo gallery,
  the videos, and every review in a toggle per star level. Photos and videos are uploaded into Notion (or, unticked,
  shown from Amazon). One-time setup: create an integration at notion.so/profile/integrations, copy its secret into
  the page, then on your Notion page use **··· > Connections** to add the integration and paste the page's link.
  The secret is kept in this browser only and sent only to Notion.
- **Copy for Notion** → no setup: the same page on the clipboard, paste it into any Notion page.

## Layout
- `extension/lib/core.js`: link parsing, row builders, `toCsv` (lifted unchanged from the original tool) + storage packing (and the combined layout the parked Prepare for AI uses).
- `extension/lib/engines.js`: code run inside the worker tab (the old bookmarklet grabbers without overlay/clipboard).
- `extension/background.js`: job queue, worker windows, per-platform engines, retries, pause/resume, login detection.
- `extension/app.*`: the menu, Universal and platform pages.
- `extension/lib/assets.js` + `extension/assets-ui.js`: Amazon Assets' file names, reviews.md, the Notion page blocks
  (pure, tested) and the page's downloading and Notion sending.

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
- Amazon caps lists at 100 reviews per star filter. Scraping is against these sites' terms: keep volumes modest.
- Amazon Assets reads review videos from the review markup (hidden `video-url` inputs, `data-video-url`, or any
  `.mp4`/`.m3u8` address in it), checked against mocks only. Free Notion workspaces take uploads up to 5 MB: bigger
  files are shown from Amazon instead (the page says how many).
- The YouTube key is built in as a default (change it in Grab settings); anyone with a copy of the extension can use it.

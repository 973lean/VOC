# VOC roadmap

Read before UI work; move items to Done with each release (and add the user-visible ones to `extension/changes.json`).

## Next
- **Notes become builds**: a scheduled Claude task reads new GitHub issues labelled `notes` overnight, builds and ships
  them to `main`, and replies on the issue. Needs the owner's go-ahead to create the scheduled task.
- **Settings search** and a **Features** list of on/off switches once Settings grows.
- **AI summaries** with the owner's Claude API key (stored locally in Settings), starting from the parked Prepare for AI.
- **Code-sign the installer** so Windows stops warning on first install.
- **Amazon**: confirm the new reviews page's next-page replies against a real account (the JSON path is verified only
  on the saved page and mocks; the click fallback covers it).

## Done
- 3.2: the extension and the app share one list once paired; connection badge and #IDs on both sides; version check.
- 3.1: right-click in Chrome sends links to VOC (local-only connection with a code); notes capture (Ctrl+K / type anywhere) and Send to GitHub issue; Settings → Changes; Install button; one ⋯ menu
  and right-click; rows update in place; two-line titles; state-not-instructions messages; version from package.json.
- 3.0: Windows desktop app with auto-update; renamed VOC; Home + platform tabs; limits on each tab; Amazon's new
  reviews page.

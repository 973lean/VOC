# Prepare for AI (parked)

Taken out of the extension for now. It turned grabbed data or CSVs into one filtered, compact text for a single LLM chat
(filters, repeat merging, token budget with balanced sampling or parts, prompt templates, item IDs like `S2.14`).

To bring it back: move `prepare.html` and `prepare-page.js` into `extension/`, `prepare.js` into `extension/lib/`
(and change its `require` back to `./core.js`), then add a link to `prepare.html` in `app.html`.
It still depends on `unifiedFromLean` and `UNIFIED_COLUMNS` in `extension/lib/core.js`, which were kept for that reason.
Tests: `node --test parked/prepare-for-ai/prepare.test.js`

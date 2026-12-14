---
name: self-check
description: Use before calling any VOC UI or behaviour change done. Renders the real page, drives it, scores it on 8 areas against DESIGN_SYSTEM.md, fixes what scores low and repeats (at most 4 rounds), then runs the tests.
---

# Self-check loop

Run this before saying a change is done. Read `DESIGN_SYSTEM.md` first.

## 1. Render the real page
`node tools/self-check.js` renders `extension/app.html` with sample data (`tests/ui/stub.js`) at narrow (760px),
normal (1180px) and wide (1700px), empty and full, light and dark, plus the row menu, the note box and each Settings
view. It fails on page errors or anything wider than the window. Look at every screenshot in
`tests/e2e/out/self-check/`. If the change adds a state the stub doesn't show (a new status, a long name, an empty
list), add it to the stub first.

## 2. Drive it
Click, right-click, type, paste, press Esc/Enter, open and close menus, on the actual elements the change touched.
Add the interaction to `tests/e2e/flow.js` so it stays covered (it runs against the extension and the desktop app).

## 3. Score it: 8 areas, 0–10 each
1. **One thing matters**: one primary action and one main surface per screen.
2. **Hierarchy**: brightness, not colour; quiet things are visibly quieter.
3. **Space and alignment**: consistent gaps, nothing cramped, edges line up.
4. **No helper text**: labels and data only.
5. **State is visible**: you can tell what's running, done, waiting on you, failed, without reading instructions.
6. **Controls**: hidden until approached, one ⋯ menu + right-click, nothing moves under the pointer, no redraw under
   the user.
7. **Edge cases**: empty, very long titles, narrow and wide windows, dark mode.
8. **Consistency**: tokens and components from `DESIGN_SYSTEM.md`; matches the rest of the app.

Pass = every area 8 or more and an average of 8.5 or more. Write the scores down with one line on the weakest area.

## 4. Fix and repeat
Fix what scored lowest, then go back to step 1. At most 4 rounds; if it still doesn't pass, say which area and why.

## 5. Then
- Run `npm test`, `npm run test:e2e`, `xvfb-run -a npm run test:desktop`.
- Add a line to `extension/changes.json` for each user-visible change; update `ROADMAP.md`.
- For bigger changes, ask two fresh reviewer agents (one reads the code, one drives the UI). Give them the spec, not
  your conclusions; they report without editing. Re-run their reproductions after fixing.
- Say plainly what wasn't verified.

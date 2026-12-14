# VOC design system

Read before any UI work. The look is calm, spacious and monochrome: one thing matters on each screen.

## Principles
1. **One thing that matters.** Each screen has one primary action (black button) and one main surface. Everything
   else is visibly quieter.
2. **Hierarchy by brightness, not colour.** One ink at three strengths (`--ink`, `--ink-2`, `--ink-3`). Colour only
   for state: running (blue dot), done (green), needs you (amber), failed (red).
3. **Space instead of borders.** Prefer whitespace; a hairline (`--line`) only where rows need separating.
4. **No helper text.** Labels and data only. Explanations, if any, go in a `title` tooltip.
5. **Controls hide until approached** (row ⋯ appears on hover) and stay visible while something is on.
6. **One ⋯ menu plus right-click** instead of rows of buttons. Destructive items are red and last, and confirm.
7. **Nothing moves under the pointer.** Rows update in place; lists keep their order; the row ⋯ has a reserved column.
8. **Show state, not instructions.** "Grabbing · 2/4", "Amazon · sign in", "Ready · installs on restart".
9. **Truncate on purpose.** Titles: two lines then an ellipsis, inside 85% of their column; full text in the tooltip.
10. **Hide what can't be used.** No disabled primary buttons: Grab all hides when nothing is waiting; the dock hides
    until there's something to download.

## Tokens (`extension/styles.css`, `:root`)
- Colours: `--bg`, `--surface`, `--ink`, `--ink-2`, `--ink-3`, `--line`, `--line-2`, `--hover`, `--accent`,
  `--ok`, `--warn`, `--err`, `--run`. Dark mode swaps them under `prefers-color-scheme: dark`.
- Type: `--font` (Segoe UI Variable Text, system fallbacks), `--display` for headings. Sizes: 34px page title,
  16px paste bar, 14px body, 12.5–13px secondary.
- Radius: 14px base, 16–18px for big surfaces (paste bar, cards, list, dock), 9–11px for buttons, pills fully round.
- Spacing: page max-width 920px, 56px top padding, 26–28px between blocks, 14px card gaps.

## Components
- **Top bar**: wordmark, tabs (Home + one per platform, a dot shows running/needs-you), right: connection badge,
  update pill, settings.
- **Connection badge**: pill with a dot (green connected, amber update needed, grey not reachable) and the other side:
  "VOC 3.2.4 #1a2b" in Chrome, "Chrome" in the app. Hidden when not paired. Click → Settings.
- **Page head**: title (+ quiet subtotal), ⋯ menu, Stop (while running), Grab all (only when something waits).
- **Paste bar**: the big input; pasting anywhere also adds links.
- **Limits row** (platform tabs): how much that platform grabs, editable in place.
- **Cards** (Home): icon, name, link count, limit, state.
- **List**: dot · title (2 lines) · count · ⋯; one quiet status line under the title when there's something to say.
- **Dock** (bottom, floating): file name, Lean/Wide, row count, Download.
- **Sheet** (Settings / Notes / Changes): segmented nav, uppercase section labels, label/value grid.
- **Menu**: floating list, 180px min, red destructive last.
- **Capture**: centred input over a dim veil; Ctrl+K or typing anywhere; Enter keeps it, Esc closes.
- **Toast**: bottom centre, short, ink on paper (red for errors).

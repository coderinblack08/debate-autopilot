# Autopilot Flow Integration

A CardMirror plugin that sends what you just cut into a Debate Autopilot flow and finds it
there again. Put the cursor in a card or select a range, and one keystroke drops the
extracted blocks, tags, analytics and cites into the active flow at the active cell. Every
cell remembers the line it came from, so Reveal in Autopilot selects the cells a passage
produced, and Autopilot's Jump to source (⌘J) takes you back to the line in CardMirror.

Nothing leaves the machine. The two apps talk over loopback HTTP through CardMirror's
`cardmirror-bridge` handshake, with a per-launch token the plugin never sees.

## Commands

| Command | Default key | What it does |
| --- | --- | --- |
| Send to Autopilot | `Mod-Alt-f` | Sends the extracted lines using the Layout setting. |
| Send to Autopilot as One Cell | none | Sends everything as a single cell, whatever the setting says. |
| Reveal in Autopilot | `Mod-Alt-e` | Selects a cell this passage produced. Run it again to walk to the next one. |

Settings (the gear on the plugin's row in Settings, Plugins): **Layout**, one cell per line
or everything in one cell, and **Empty cells after a send**, 0 to 10.

In one-cell-per-line layout a cite joins the cell above it as a second line, and pockets,
hats and blocks render bold. Putting the cursor directly on a pocket, hat or block header
without selecting text sends just that header to one cell instead of the whole section
under it; select a range to send multiple lines. A send starts at the active cell and runs
down its column, then moves the cursor below what it wrote. It never writes over text: if
it would cover a filled cell, that column's cells from the active cell down move below the
send.

## Build and load

```sh
pnpm plugin:build   # from the repo root; writes cardmirror-plugin/plugin.js
```

`pnpm dev` and `pnpm start` run this first, so `plugin.js` always matches the app you're
running. CardMirror keeps whichever build it loaded, though, so load the file again after
the plugin's source changes. If you don't, the app notices: a send from a build that can't
read cards makes ⌘E say to reload the plugin.

In CardMirror: Settings, Plugins, "Load plugin from file...", pick `plugin.js`. That path is
session-only, so repeat it after restarting CardMirror. Debate Autopilot has to have run
once so it registers as a flow app; the first Jump to source raises CardMirror's consent
prompt for `debate-autopilot`.

For an install that survives restarts, CardMirror installs from a GitHub repository whose
latest release attaches `cardmirror-plugin.json` and `plugin.js`. Repositories off its
curated allowlist need `__plugins('community-on')` in CardMirror's developer console first.

## Wire contract

Two routes on the app, both `POST` with JSON:

- `/flow` takes `{ mode, docTitle, items, space, cards? }`, where each item is
  `{ kind, text, source, key, card? }`, and answers `{ ok, sheet, written }`. A tag carries
  `card: { body, highlighted? }`, the evidence under it, so Autopilot's ⌘E can have Claude
  extend the card. The plugin API doesn't expose card bodies, so the plugin reads them from
  CardMirror's editor markup (preferring `.pmd-card-body` and falling back to plain body
  paragraphs under the tag), advancing in document order from the active selection. If a
  cited card's evidence still can't be read, the card still sends and the toast notes how
  many cards arrived without readable evidence. `cards: true` on the request says the build
  reads card bodies at all, which is how the app tells a tag with nothing under it from an
  old build.
- `/reveal` takes `{ keys, docTitle }` and answers `{ ok, matches, sheets, selected }`.

These are the shapes shreerammodi/cardmirror-ebb-plugin posts to ebb, so that plugin
pointed at `debate-autopilot` should lay out the same way. `key` is
`docId + "|" + text.toLowerCase()`; the app stores it and only compares it for equality.

The command ids are frozen. CardMirror accepts a re-registration only when the ids are
identical, so renaming or adding one leaves the plugin dead until CardMirror restarts.

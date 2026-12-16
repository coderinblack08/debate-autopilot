# ebb Functional Specification

Baseline functional specification extracted from [`shreerammodi/ebb`](https://github.com/shreerammodi/ebb) (`v1.9.2`), which is licensed under the [Mozilla Public License 2.0](https://mozilla.org/MPL/2.0/). This file is shared under that license too. This document captures domain semantics, capabilities, data models, invariants, and external interfaces while omitting presentation/layout details unless they are structurally isomorphic across interfaces.

---

## 1. Domain Model & Debate Events

### 1.1 Core Entities

- **Round (`FlowRound`):** Top-level document containing:
  - `id`, `createdAt`, `updatedAt`
  - `event`: Debate format identifier (defaults to `policy`)
  - `firstSide`: Speaking order (`aff` | `neg`; meaningful for variable-order events, defaults to `aff`)
  - `scouting`: Round metadata and decision record
  - `sheets`: Ordered collection of sheets (`FlowSheet[]`)
- **Sheet (`FlowSheet`):** A single contention/off-case/cross-ex flow containing:
  - `id`, `title`, `group` (`aff` | `neg`), `order` (numeric sort key; ties broken deterministically by `id`)
  - `kind`: `"flow"` (argument grid) or `"cx"` (cross-examination grid)
  - `startSpeechId` (optional): Leftmost speech column shown; defaults to the first speech belonging to `sheet.group` in the round's event
  - `data`: 2D matrix of `(string | null)[][]` indexed by `(row, col)`
  - `meta`: Sparse map keyed by `"row,col"` storing `CellMeta`
- **Cell Metadata (`CellMeta`):**
  - `bold?: boolean`
  - `highlight?: boolean`
  - `card?: boolean` (marks cell as evidence)
  - `group?: boolean` (marks cell as part of a contiguous grouped run)
  - `kicked?: boolean` (marks argument dead/conceded/kicked)
  - `extended?: boolean` (marks argument carried forward from a prior speech)
  - `source?: CellSource` (external document provenance: `app`, opaque `token`, optional stable `key`, optional `title`)
  - `answers?: { sheetId: string; row: number; col: number }` *(reserved schema field; unused)*
- **Scouting & Decision (`Scouting`):**
  - `affSchool`, `negSchool`
  - `aff: { first: Debater, second: Debater }` and `neg: { first: Debater, second: Debater }` (each `Debater` has `first`, `last`)
  - `tournament`, `round`, `flight`, `date`, `judge`
  - `decision`: `{ vote?: "aff" | "neg", rfd?: string, peerNotes?: Record<EndpointId, string> }`

### 1.2 Supported Debate Events & Column Derivation

Columns are never persisted; they are derived from `(event, firstSide, sheet.kind, sheet.startSpeechId)`.

| Event ID | Name | Side Labels & Speaker Slots | Speech Order (Strict Alternation from `firstSide`) | Variable Order? | Cross-Ex Sheet |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `policy` | Policy | `Aff` (`1A`, `2A`), `Neg` (`1N`, `2N`) | `1AC`, `1NC`, `2AC`, `Block` *(aliases: 2NC, 1NR)*, `1AR`, `2NR`, `2AR` | No | Directional (`CX`): `1AC CX` (Q: Neg), `1NC CX` (Q: Aff), `2AC CX` (Q: Neg), `2NC CX` (Q: Aff) — each period has `Question` and `Response` columns |
| `pf` | Public Forum | `Aff` (`1A`, `2A`), `Neg` (`1N`, `2N`) | Alternated from flip side: `AC`/`NC`, `AR`/`NR`, `AS`/`NS`, `AF`/`NF` | Yes | Shared (`Cross-Examination`): `First Cross`, `Second Cross`, `Grand Cross` — each period has two columns labeled by side (`Aff` / `Neg`) |
| `ld` | Lincoln-Douglas | `Aff` (`1A`, `2A`), `Neg` (`1N`, `2N`) | `1AC`, `1NC`, `1AR`, `2NR`, `2AR` | No | Directional (`CX`): `1AC CX` (Q: Neg), `1NC CX` (Q: Aff) |
| `parli` | Parliamentary | `Gov` (`PM`, `MG`), `Opp` (`LO`, `MO`) | `PM`, `LOC`, `MGC`, `Block` *(MOC + LOR)*, `PMR` *(search aliases include Policy equivalents)* | No | None (no CX sheet created) |

- **Side Normalization:** Internally sides are always `aff` / `neg`. All user-facing text and exports translate them through the event's side labels (e.g., `Gov` / `Opp` for Parliamentary).
- **Speaking Order Swap (`round.swapOrder`):** For variable-order events (PF), flips `firstSide` mid-round. If stored data is wider than derived columns after a swap, overflow columns remain visible and exported rather than truncated.
- **Team Code Derivation:**
  - Blank school -> `""`
  - Two debaters with last names -> `<School> <alphabetized last-name initials>`
  - One debater -> `<School> <first initial><last initial>`
  - School only -> `<School>`
  - Round display title uses `<AffCode> vs <NegCode>` (falling back to side labels), or the filename stem when neither team is entered.
- **New Round Defaults:** Creates the event's CX sheet (if applicable, pinned at `order = -1`) and one initial flow sheet titled `"1."` assigned to `firstSide` at `order = 0`.

---

## 2. Flowing Grid & Editing Semantics

### 2.1 Navigation & Selection

- **Grid Movement:** Standard directional cell navigation, `Enter` (commit and advance), `Alt+Enter` (newline within cell), `Tab` (commit and advance right; at edge column stays in grid rather than losing focus), `Esc` (cancel edit), `F2` (edit cell), `Delete` (clear cell).
- **Excel-Style Smart Jump (`Mod+Arrows`):** Jumps across contiguous filled/empty runs to data boundaries within valid columns.
- **Cross-Ex Alternating Enter (Configurable):** On CX sheets, `Enter` moves left-column -> right-column on the same row (Question -> Response), and right-column -> left-column one row down (Response -> next Question). `Shift+Enter` reverses this path, clamping at row 0 left column. Overflow columns fall back to vertical movement.
- **Speech Alignment Mode (Configurable):** When enabled, sheets starting after the round's first speech prepend inert, non-editable leading spacer columns equal to the count of preceding speeches so every speech occupies a fixed horizontal column index across all sheets.
- **Speech Switcher:** Jumps the cursor to the top row of a specified speech column across sheets (in single-sheet mode focuses the topmost flow sheet; in split mode targets the focused pane without changing displayed sheets).

### 2.2 Cell, Column, and Row Mutations

- **Insert Cell (Column-Only Shift):**
  - `cell.insert` (at cursor) / `cell.insertBelow` (one row below cursor, moving selection there).
  - Shifts only the active column's text and metadata down by one row; adjacent speech columns are untouched. Automatically appends a row if needed.
- **Row Operations:** `row.insertAbove`, `row.insertBelow`, `row.delete` across all columns of the sheet.
- **Modal Block Move (`cell.move`):**
  - Captures the selected rectangular cell range across one or more columns.
  - Interactive vertical shifting: `Up`/`Down` moves the block one row (rotating displaced cells cleanly); `Mod+Up`/`Down` jumps to the next filled cell.
  - `Enter` commits the net displacement as a **single undoable action** preserving text and metadata; `Esc` reverts to entry state without pushing to undo history.
- **Append Mode (Configurable):** When enabled, typing while a non-empty cell is selected appends to existing text rather than overwriting it.
- **Insert Paste (Configurable):** When enabled, pasting shifts existing cells in the target columns downward rather than overwriting them.
- **Metadata-Preserving Clipboard & Undo/Redo:**
  - Internal copy/cut/paste preserves both text and `CellMeta` (`bold`, `highlight`, `card`, `group`, `kicked`). External clipboard pastes remain plain text.
  - Undo/Redo (`edit.undo`, `edit.redo`) atomically restores both cell text and cell metadata/provenance.
- **Provenance & Extension Hygiene:** Emptying a cell automatically clears `extended` and `source` provenance (since both assert origin of text). Editing a linked cell without emptying it preserves `source`. Cutting also clears visual decorations from vacated cells.

### 2.3 Debate-Native Markings & Argument Workflows

- **Semantic Cell Toggles:**
  - `format.toggleBold`, `format.toggleHighlight`, `format.toggleCard`, `format.toggleGroup`, `format.toggleKicked`.
  - Over multi-cell selections, the target on/off state is determined by the **first cell** so mixed selections converge uniformly rather than inverting individually.
- **Extend to Next Speech (`cell.extend`):**
  - Requires a contiguous selection within a single non-CX speech column containing at least one non-empty cell, and a later speech column belonging to the **same side** (e.g., `1AC -> 2AC`, `1NC -> Block`).
  - Copies the selected vertical run into the same starting row of the next same-side speech column, shifting existing cells in the target column downward and appending sheet rows if needed so nothing is overwritten.
  - Preserves text, `bold`, `highlight`, `card`, `group`, and `source`; strips `kicked` and prior `extended`.
  - Sets `extended = true` on the **first non-empty cell** of the copied run (metadata marker, not editable cell text).
  - Moves selection to the newly extended run; undoable in a single step.
- **Insert Argument Number (`cell.numberArg`):**
  - Formats a marker from a configurable template supporting `%Speech%` (column short label) and `%Number%` (default: `"%Speech% #%Number% "`; if `%Number%` is omitted, count is appended).
  - Scans upward in the same column for the nearest cell starting with a matching marker (loose whitespace matching) and increments its count by 1 (defaults to `1` if none above, allowing manual restarts partway down a column).
  - If the current cell already begins with a marker, replaces it in place (renumbering rather than stacking).
  - Leaves the cell open for editing with caret positioned immediately after the marker (or preserving relative caret offset if already editing).

---

## 3. Sheet Management & Multi-View Workflows

- **Sheet Creation:** Add single `Aff` or `Neg` sheet (`sheet.newAff`, `sheet.newNeg`), or bulk-create `N` sheets for a side in one atomic update (activating the first created sheet).
- **Sheet Renaming (`sheet.rename`):** In-place rename; blank input reverts to previous title.
- **Sheet Deletion with Undo:** Removing a flow sheet immediately offers a reversible restore action preserving the sheet's full contents and active state.
- **Sheet Navigation:** Next/previous flow sheet (`sheet.next`, `sheet.prev`), direct jump to flow sheets 1–9 (`sheet.jump1`–`sheet.jump9`), and direct access to the pinned CX sheet.
- **Sheet Selection & Reordering:**
  - Single-sheet or contiguous multi-sheet block selection (`sheet.extendUp`, `sheet.extendDown`, or range-select gesture).
  - Move active sheet or selected block up/down (`sheet.moveUp`, `sheet.moveDown`) or drag-reorder as a contiguous unit preserving internal block order.
  - Sheet selection range is local session state (not persisted or replicated).
- **Split View:**
  - `split.toggle`: Displays two sheets simultaneously (defaults second pane to next sheet); collapsing retains the focused pane's sheet.
  - `split.focusLeft` / `split.focusRight`: Switches active keyboard target between panes.

---

## 4. Search, Command Dispatch & Keybindings

- **Cell Search (`sheet.quickSwitch`):**
  - Searches all non-empty cells across all sheets (including CX).
  - Order-independent multi-token AND matching across cell text (primary rank) and sheet title + column name/short label/aliases (secondary rank, e.g., `"2ac warming"` or `"mgc warming"`). Ties preserve sheet order then row-major order.
  - Results include speech/side context and card indicator; selecting a hit jumps directly to `(sheetId, row, col)` and focuses it.
- **Command Palette (`palette.open` or `>` prefix in search):**
  - Searches all registered application commands (including hidden keyword aliases like `"strikethrough"` -> `Toggle kicked`) plus dynamic speech-jump actions for the current round's event.
  - Filters out commands belonging to disabled features or non-applicable events (e.g., `round.swapOrder` hidden on fixed-order events).
- **Configurable Flat Keymap:**
  - Every app command has a stable `CommandId` and optional default chord (platform-aware `Meta` on macOS, `Ctrl` elsewhere).
  - Users can override or reset any configurable binding. OS-reserved chords (`Mod+A/C/V/X/Q`) cannot be bound.
  - Commands are classified exhaustively along two axes:
    - `EDITS_ROUND`: Blocked when the user is a read-only `viewer` in a shared session.
    - `GRID_SCOPED`: Suppressed when keyboard focus is inside a non-grid text input (active grid cell editor remains allowed).
  - Desktop native application menus dynamically synchronize their accelerators with effective user bindings and suspend accelerators while recording a new binding.

---

## 5. Speech Timing & Word Count

- **Active Speech Estimation:** Continuously computes total word count across all non-CX flow sheets for the speech column currently under the cursor, and estimates duration (`M:SS`, rounded up to whole seconds) using configurable `speakingWpm`.
- **Selection Override:** When multiple cells are selected, switches to displaying word count and estimated duration for the selected cells only.

---

## 6. Judge & Post-Round Tools (Scouting, RFD & Decision View)

- **Round Info / Scouting (`info.open`):** Editable fields for schools, 4 debaters, tournament, round, flight, date, judge, and toggleable `vote` (`aff` | `neg` | undecided).
- **RFD Editor (`rfd.toggle`):**
  - Markdown-capable editor for the local user's Reason for Decision (`scouting.decision.rfd`) with Edit and rendered Preview modes and optional Vim keybindings.
  - **Flow-Cell Autocomplete:** Automatically activates on Markdown blockquote lines (`> ...`) and manually via explicit completion trigger anywhere. Fuzzy-matches every filled cell in the round (tagged by side). Accepting a multi-line cell on a blockquote line prefixes every subsequent line with the blockquote marker.
  - **Asymmetric Peer Notes:** Collaborators' RFDs are stored separately under `scouting.decision.peerNotes[endpointId]` and rendered as read-only authored sections beneath the owner's RFD in Preview, Print, and Excel export.
- **Decision View (`view.decision`):**
  - Read-only comparison workspace laying out the CX sheet and the last `N` speeches of every flow sheet alongside the RFD editor.
  - **Speech Range (`decisionSpeeches`):** Defaults to `2` (last speech per side, e.g., `2NR` + `2AR`); configurable back to the first speech of the round.
  - **Automatic Compaction & Filtering:**
    - CX sheet shows only periods containing non-empty text (or all periods if none have text yet).
    - Each panel strips rows that are blank across all of its displayed columns while preserving horizontal alignment between the columns shown.
    - Panels with text in the selected range show automatically; empty sheets auto-hide. Users can manually override visibility per sheet (session-local).

---

## 7. Export, Print & File Transfer

- **Excel Export (`flow.export` -> `.xlsx`):**
  - Always prompts for destination path via save picker; default filename matches the open `.ebb` stem (or dated fallback if unsaved).
  - Worksheets generated in order:
    1. `Info`: Tournament, Round/Flight, Date, Judge, Schools, Debaters (with event-specific speaker labels), Decision vote.
    2. `RFD` *(omitted if no vote, local RFD, or peer notes)*: Vote, local RFD, followed by labeled sections for each peer's notes.
    3. All sheets in `ebb` order (CX first, then flow sheets): Frozen header rows (2-tier merged period headers on CX; 1-tier speech headers on flow sheets), side-colored tab colors on flow sheets, side-colored text, wrapped top-aligned cells, bold, highlight fill, bottom card border, left group border, diagonal kicked border.
- **Print Output:** Renders a non-virtualized static table of all sheets (trimmed of trailing empty rows, preserving overflow columns and cell decorations) followed by RFD and peer notes.
- **Native File Drag-Out (Desktop):** Initiating a file drag from the open round flushes pending saves and hands the existing `.ebb` file path to the OS drag-and-drop system for dropping into external apps.

---

## 8. Real-Time Peer-to-Peer Collaboration (Desktop-Only)

### 8.1 Privacy & Opt-In Invariants

- **Master Switch (`collabEnabled`, default `false`):** When off, no network endpoint is bound, no peer is dialed, no relay is contacted, and all collaboration commands are inactive. Turning it off mid-session tears down active sessions immediately.
- **Idle Listening (`collabListenEnabled`, default `false`):** Separate opt-in controlling whether an endpoint stays bound between rounds to receive invites from saved contacts or auto-resume previously shared rounds on reopen.
- **Relay Toggle (`collabRelayEnabled`):** Controls whether sessions may fall back to a relay across networks vs. direct LAN/mDNS connections only.
- **No Discovery Registry:** DNS peer discovery is permanently disabled; addressing relies solely on local mDNS or manually exchanged tickets/relay URLs.
- **Round-Scoped Access:** A peer link transfers data strictly for the single shared round—never filesystem paths, folder listings, or other rounds.

### 8.2 Session Lifecycle, Pairing & Roles

- **Pairing Codes (`collab.share`, `collab.shareView`, `collab.join`):**
  - Host generates an 8-character Crockford Base32 code. Both sides deterministically derive a temporary rendezvous Ed25519 key and relay via HKDF-SHA256.
  - Pairing handshake exchanges an authenticated session `Ticket`; guest identity and relay are read from the authenticated transport connection.
  - Codes expire on dialog close, session end, 10 minutes, or redemption (for editor codes, redemption locks the code to the redeemed peer's `EndpointId` so they can retry if the subsequent join drops).
- **Contacts & Direct Invites (`collab.invite`, `collab.inviteView`):**
  - Users have a persistent local identity (`EndpointId`, readable from disk without binding a network socket) and an optional display name (defaults to machine hostname without persisting hostname into synced config).
  - Saved contacts store `{ name, relay? }` keyed by `EndpointId`. Contacts carry **no global role**.
  - Incoming invites queue in an inbox and can be accepted on the start screen or inside a round.
- **Per-Round Roles:** `editor` (read/write) or `viewer` (read-only), assigned per invitation and persisted in the round's peer record. Host rejects writes from viewers. Viewers may still save local `.ebb` files.
- **Graceful Leave vs. Drop:** Ending a session (`collab.end`) or closing a window flushes a `bye` message so peers stop redialing. Unexpected disconnects trigger automatic backoff reconnection by the dialing side. Individual peers can be disconnected by the host.

### 8.3 CRDT Replication, Presence & Conflict Semantics

- **Data Model (`CollabDoc`):**
  - Round fields and sheet fields are dotted leaf-path Last-Writer-Wins (LWW) registers stamped with Hybrid Logical Clocks (HLC), preserving unknown future fields across builds.
  - Cells within each column are ordered by immutable **fractional indexing** (`rank`, tie-broken by creator `actor`).
  - `text` and `meta` carry independent HLC stamps so concurrent formatting and text edits do not clobber each other.
  - Undo history rebases against concurrent remote operations.
- **Delete-Wins & Explicit Loss Reporting:**
  - Row/cell deletions are permanent tombstones (`deleted` stamp) so deleted rows do not resurrect out of alignment.
  - If a partner's deletion buries text authored by the local user (or seeded from the opened file), the system detects the loss during merge and explicitly notifies the user naming the partner and quoting the affected text (or count if multiple).
- **Presence & Soft Cell Locking:**
  - Broadcasts live peer cursor positions with TTL expiration.
  - Distinguishes passive cursor presence from an actively open cell editor (soft lock) to warn/prevent concurrent edits to the same cell.
  - Viewer cursors can be hidden via `collabShowViewers`.
- **Replica Persistence:** CRDT state and known round peers persist in sidecar storage separate from the `.ebb` JSON file.

---

## 9. CardMirror External Bridge Integration (Desktop-Only)

Opt-in loopback HTTP integration (`cardmirrorEnabled`, default `false`). The local listener activates only while CardMirror is running.

- **Inbound Flowing (`/flow`):**
  - Accepts extracted document items (`kind`, `text`, `source` token, `key`), `mode` (`"column"` | `"cell"`), `docTitle`, and trailing `space` (0–10 empty rows).
  - **Column mode:**
    - `pocket`, `hat`, `block` -> `bold = true`
    - `tag` -> `card = true`
    - `cite` -> folded onto a newline inside the preceding cell (unless leading)
    - `analytic` -> plain cell
    - Optional blank row insertion between consecutive arguments (`cardmirrorSpaceArguments`).
  - **Cell mode:** Concatenates all items with newlines into a single cell stamped with the first item's provenance.
  - Respects `insertPaste` semantics and stamps `CellSource` provenance on imported cells.
- **Bidirectional Navigation:**
  - `cell.jumpToSource`: Sends a cell's provenance token to CardMirror to jump to that source line (disabled for cells whose provenance originated on a remote collaborator's machine).
  - Inbound `/reveal`: Matches stable item `key`s across sheets to jump to and select the corresponding flow cell.
- **Outbound Send (`cell.sendToDoc`):**
  - Sends selected cells to CardMirror using configurable `cardmirrorTextType` (`analytic`, `tag`, `block`, `hat`, `pocket`, `body`).
  - For heading/outline kinds (everything except `body`), positionally maps returned provenance tokens back onto sent cells (all-or-nothing; never overwrites existing provenance; cells with folded cites account for two blocks and retain the first line's token).
- **Push Edits Back to Source (`cardmirrorPushEdits`, separate opt-in, default `false`):**
  - Settled manual edits to the **first line** of a locally linked cell push `/replace` to CardMirror and store the newly minted replacement token back on the cell.
  - Never pushes emptied cells (never deletes document text), foreign-sourced cells, remote peer writes, or structured grid shifts.
  - **Mid-Run Insertion:** Typing text into an unlinked cell bounded by linked cells both immediately above and below (no blank separator) pushes `/insert-after` the cell above and links the new cell on success. Ambiguous/timed-out insert outcomes are suppressed from retrying for the session to avoid duplicates.
  - Distinct failure reasons notify once per session rather than repeating on every keystroke.

---

## 10. Local-First Persistence, Safety & Multi-Window Lifecycle

- **File Format (`.ebb`, Version 3):**
  - Pretty-printed JSON `{ version: 3, round }`.
  - Strict schema validation on read and write, refusing newer unsupported versions, retired versions (`< 3`), malformed types, prototype-pollution paths, excessive cell counts (`MAX_ROUND_CELLS = 2,000,000`), and oversized payloads (`MAX_FLOW_BYTES = 64 MiB`; CRDT projection budgeted to `MAX_ROUND_BYTES = 48 MiB`).
  - Legacy single-round and multi-round backup files can be imported into the flows folder with fresh round IDs; legacy IndexedDB storage offers one-time migration to `.ebb` files.
- **Autosave & Crash Recovery:**
  - New flows write immediately to disk on creation (no unsaved buffer state).
  - Debounced autosave (`500ms`) with a `2,000ms` max-wait ceiling during continuous typing and sequence guards preventing stale writes from overwriting status.
  - **Recovery Copy (Swap):** Every save writes a recovery copy beside app config before updating the `.ebb`, removing the recovery copy once the primary write succeeds. Reopening automatically restores from a newer valid recovery copy if the primary file write failed.
  - **External Conflict Detection:** Tracks file `mtimeMs` and surfaces a conflict state instead of silently overwriting files modified externally (e.g., cloud sync).
- **File & Folder Operations:**
  - `flow.new`, `flow.open`, `flow.save`, `flow.saveAs`, `flow.reveal` (reveal in OS file manager), `flow.close`.
  - Configurable default flows folder (`flowsDir`), recent files list (quick-access on start screen), and Windows Controlled Folder Access detection with elevated whitelist helper.
- **Multi-Window & Clean Shutdown:**
  - Every open `.ebb` runs in an independent window (`window.new`, `window.close`).
  - Closing a window or quitting runs a coordinated flush-before-exit handshake across affected windows (flushing flow writes and sending collab `bye` messages).
- **Configuration Sync (`config.toml` on Desktop):**
  - Mirrors all preferences, contacts, and the full nested keymap tree to a human-editable `config.toml` (preserving comments), syncing live across all open windows.
- **Desktop Updates:** Signed opt-in automatic update checks (`autoCheckEnabled`), silent background download, explicit user-triggered install and restart.

---

## 11. Complete Configurable Settings Inventory

| Category | Setting | Functional Effect |
| :--- | :--- | :--- |
| **Display** | `theme` | `light` \| `dark` \| `system` |
| | `defaultGridZoom` | Initial zoom factor for new sessions (independent of live session zoom) |
| | `scrollZoom` | Enables `Mod+Scroll` / pinch zoom on the grid |
| | `alignSpeeches` | Prepends inert leading columns so speeches align horizontally across sheets |
| | `boldCells` | Local-only visual bolding of all cells (unpersisted to `.ebb`/collab/export) |
| | `affColor` / `negColor` | Custom side color overrides (with reset to defaults) |
| | `tooltips` | Enables/disables hover tooltips |
| | `speakingWpm` | Words-per-minute used by the speech duration estimator |
| **Editor** | `insertPaste` | Paste shifts existing column cells down instead of overwriting |
| | `appendEdit` | Typing on a selected filled cell appends instead of replacing |
| | `cxEnterAlternates` | `Enter` alternates Question <-> Response on CX sheets |
| | `rfdVim` | Enables Vim keybindings inside the RFD editor |
| | `argMarker` | Custom template for `cell.numberArg` (`%Speech%`, `%Number%`) |
| | `flowsDir` | Default directory for newly created `.ebb` files |
| | `decisionSpeeches` | Number of trailing speeches shown per sheet in Decision View |
| **CardMirror** | `cardmirrorEnabled` | Master switch for CardMirror bridge |
| | `cardmirrorSpaceArguments` | Inserts blank rows between arguments in column-mode sends |
| | `cardmirrorTextType` | Target CardMirror block style for outbound sends |
| | `cardmirrorPushEdits` | Pushes local edits/mid-run inserts back to CardMirror documents |
| **Collaboration** | `collabEnabled` | Master switch for P2P shared editing |
| | `collabRelayEnabled` | Allows relay fallback beyond direct LAN connections |
| | `collabListenEnabled` | Keeps endpoint bound between rounds for saved-contact invites / auto-resume |
| | `collabShowViewers` | Shows or hides read-only viewer cursors on the grid |
| | `collabName` | Broadcast display name override |
| | `contacts` | Saved partner `EndpointId` -> name directory |
| **Keyboard** | `keymapOverrides` | Per-`CommandId` custom chord overrides |
| **Updates** | `updateConfig.autoCheckEnabled` | Opt-in background update checks |

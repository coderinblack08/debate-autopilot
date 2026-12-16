# Working on debate-autopilot

Several agents work on this repo at once, each on its own feature in its own session. The
rules below exist so that nobody's work collides with anyone else's, and so that any agent
can pick up, finish, or merge a branch it didn't start. `main` is always green and is the
only thing you branch from.

## The app in one paragraph

An Electron app (electron-vite, React 19, Tailwind v4) for flowing policy debate rounds in
spreadsheet-style grids. `src/main` is the Electron main process (window, IPC, the Claude
API routes in `src/main/ai`, the CardMirror bridge in `src/main/bridge.ts`); `src/preload`
exposes `window.api`; `src/renderer` is the React app; `src/shared` holds types used on both
sides of IPC. `ui/` is the design system package (`@autopilot/ui`) and `docs/` is the site
that showcases it. `server/` is the Cloudflare Worker released apps call for AI. `cardmirror-plugin/` is a plugin for the CardMirror card editor that
talks to this app. `EBB_SPEC.md` is the product spec, drawn from the ebb project.

This repository is public, and so are its PRs, branches and screenshots. Use made-up rounds in
anything you push or capture, never the user's real flows, files or evidence.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm worktree <name>` | Create your feature worktree (see below) |
| `pnpm dev` | Rebuild the CardMirror plugin, then run the Electron app with hot reload. **User only: agents never run this** (see below) |
| `pnpm dev:web` | Serve just the renderer to a browser tab, for checking and capturing UI (section 4) |
| `pnpm docs:dev` | Run the design system docs site |
| `pnpm check` | Typecheck, tests, and the app, server and docs builds |
| `pnpm test` | Unit tests (vitest) only |
| `pnpm plugin:build` | Bundle the CardMirror plugin to `cardmirror-plugin/plugin.js` |
| `pnpm server:dev` | Run the AI server locally, with a local database and the key in `.env` |
| `pnpm server:deploy` | Deploy the AI server (see "Releasing") |
| `pnpm invite <name>` | Make an access code for someone; `--list` and `--revoke <name>` too |
| `pnpm release` | Publish the version in `package.json` (see "Releasing") |
| `pnpm pr-media <file>...` | Upload screenshots or GIFs for your PR and print Markdown links (section 4) |

**Never open the desktop app.** Agents don't run `pnpm dev`, `pnpm start`, `electron-vite
dev` or `preview`, `electron .`, or anything else that launches an Electron window, and
don't use computer use or `screencapture` on the user's screen. A window popping up in
front of the user while they work is the thing they've asked never to see, so every UI
check happens out of sight in your harness's browser against `pnpm dev:web` (section 4).
`pnpm dev` and `pnpm start` refuse to run when they detect an agent's shell
(`scripts/no-agent-electron.sh`); don't work around that guard.

## 1. Start: one feature, one worktree, one branch

Never build a feature in the main checkout (`debate-autopilot/`), and never edit files in
another agent's worktree. Create your own:

```sh
pnpm worktree <feature-name>     # e.g. pnpm worktree speech-timer
cd ../debate-autopilot-<feature-name>
```

That fetches `origin`, creates branch `feat/<feature-name>` from the latest `origin/main` in
a sibling directory, installs dependencies, and links the main checkout's `.env` so the AI
features have a key. Do all of your work, commits and dev servers in that directory.

Keep a feature small enough to land in one session if you can: a branch that lives for
hours rarely conflicts, and one that lives for days always does. Split big work into
features that land one after another.

## 2. While you work: commit and push early

Your pushed branch, not your worktree, is what other agents can see. Uncommitted changes
are invisible to everyone else and are lost if your session ends.

- Commit whenever something works, with a message that says what and why.
- Push after your first commit and regularly after: `git push -u origin HEAD` the first
  time, `git push` after.
- Stay current with main: `git fetch origin && git rebase origin/main` before you land,
  and whenever main has changed something you touch.

## 3. Pausing or handing off

If you stop before the feature is done, leave it so another agent can continue without
asking you anything:

1. Commit everything, even half-finished work (prefix the message with `WIP:`), and push.
2. Open a draft PR: `gh pr create --draft --base main --fill`, then edit the body to
   include a **Status** section: what's done, what's left as a checklist, anything you
   tried that didn't work, and how to verify the feature.
3. Leave no uncommitted changes in your worktree. `git status` must be clean.

## 4. Show your work: screenshots and recordings

The user decides whether a feature merges by looking at it, so every PR that changes
anything visible carries proof that it works, captured from the running app in your
worktree after your last change, never a mockup or a description.

**Check and capture in a browser, not the Electron window.** Run `pnpm dev:web` and open
the URL it prints with your browser tool (T3 Code's preview tools, Playwright, or whatever
you have). It's the same renderer with hot reload, and driving a browser tab doesn't take
over the user's screen the way computer use on the Electron window does. Outside Electron,
`src/renderer/src/lib/browserApi.ts` stands in for the preload's `window.api`: clipboard
copy and paste work within the tab, ⌘= / ⌘− / ⌘0 zoom the grid, and the Claude routes and
CardMirror bridge report that they're unavailable, because both live in the main process.
Don't reach for the Electron window to check those (AI features, anything CardMirror sends
or receives, native menus, window chrome): cover their logic with tests, capture whatever
the browser tab does show, and list what still needs a look in the real app under a
**Needs a manual check** line in the PR, so the user can check it when they choose. If you
add a `window.api` method, add its browser stand-in to that file too. The theme comes from the app's own
setting, not the browser's color scheme, so switch it with ⌘K → "Switch to light mode".

- **A static change** (a new panel, a restyled component, a layout fix) gets a screenshot
  of the app window cropped to the part that changed, in both light and dark mode. Include
  a before shot from `main` when the change alters something that already existed.
- **A live action** (typing, keyboard navigation, drag, an AI response streaming in,
  anything that only makes sense over time) gets a short screen recording of the action
  from start to finish, converted to a GIF so it plays inline in the PR. Keep it under
  about 15 seconds and 10 MB: `ffmpeg -i clip.mov -vf "fps=12,scale=1000:-1:flags=lanczos"
  -loop 0 clip.gif` (`brew install ffmpeg` if it's missing).

Use your browser tool's screenshot and recording features (never macOS `screencapture`,
which captures the user's real screen). Put the files in a scratch directory, not the repo. Then upload them with `pnpm pr-media <file>...`, which pushes them to a separate
`media/<feature-name>` branch (so they never land in main) and prints Markdown links that
render inline in the PR. Put those under a **Screenshots** heading in the PR body, each
with a line saying what it shows, and show the same files to the user in your reply.

If the change has no visible effect (pure logic, a refactor, build config), say so in the
PR and point to the tests that cover it instead.

## 5. Landing: get your branch into main

1. `git fetch origin && git rebase origin/main`, and resolve conflicts (rules below).
2. `pnpm check` must pass locally.
3. `git push --force-with-lease` (rebasing rewrote your commits).
4. Open the PR, or mark the draft ready: `gh pr create --base main --fill` or
   `gh pr ready`. The body says what the feature does, how to verify it, and has the
   screenshots or GIFs from section 4.
5. Ask the user to approve the merge, showing them the screenshots or GIFs and the PR
   link. Don't merge until they say yes; if they ask for changes, make them, capture
   fresh media, and ask again.
6. Merge with a squash so main stays one commit per feature:
   `gh pr merge --squash --delete-branch`. If GitHub says the branch is out of date,
   go back to step 1 (a rebase with no conflicts doesn't need a second approval).
7. Clean up from the main checkout: `git worktree remove ../debate-autopilot-<name>` and
   `git branch -D feat/<name>`.

The agent that wrote a feature lands it once the user approves. There is no separate
integration step, because the author is the one who knows what each conflicting line was
for.

## 6. Picking up someone else's branch

```sh
pnpm worktree <feature-name> --pick-up   # checks out origin/feat/<feature-name>
```

Read the PR's Status section and `git log origin/main..HEAD` before changing anything, then
carry on from section 2. If the original agent may still be active, don't take a branch
over unless the user tells you to; propose your change in a new branch instead.

## Resolving conflicts

- **`pnpm-lock.yaml`:** never hand-merge it. Take main's copy, then run `pnpm install` to
  re-add your dependencies: `git checkout --ours pnpm-lock.yaml && pnpm install && git add
  pnpm-lock.yaml`. (During a rebase, "ours" is main and "theirs" is your branch.)
- **Persisted state (`src/renderer/src/lib/store.ts`):** if two features add fields, keep
  both and give each a default in `DEFAULTS`. Saved data from older versions must still
  load.
- **Hotspots:** `src/renderer/src/components/FlowView.tsx` (grid keyboard, selection,
  clipboard, editing), `src/renderer/src/App.tsx` (app state and wiring) and
  `ui/src/index.ts` collect changes from many features. Keep your edits there small and
  localized; put new logic in new files or hooks and call into them.
- When a conflict is in code you don't understand, read the other side's commit
  (`git log -p origin/main -- <file>`) and keep both behaviors. Never resolve a conflict by
  dropping another feature's change.

## Conventions

- **UI comes from the design system.** Build with components from `@autopilot/ui`. If you
  need something new or changed, add it in `ui/src/components`, export it from
  `ui/src/index.ts`, and document it with a demo and props on the docs site
  (`docs/src/pages`, registered in `docs/src/App.tsx`), in the same PR.
- **Look and feel:** tokens live in `ui/src/theme.css`. No animations or transitions;
  everything is instant, like a native spreadsheet. The one exception is drag-to-reorder
  (`SortableList`), where the other items slide aside to show where the dragged one will
  land. Light and dark mode are equally supported, so check both. Show keyboard shortcuts with `Kbd`. 13px text everywhere.
- **Keyboard first.** Every new action gets a shortcut or a command palette entry, and
  the grid's existing shortcuts must keep working.
- **Secrets:** released apps ship with no API key. They call the server with the user's access
  code, or Claude directly with a key the user entered (`src/main/ai/access.ts`); development
  builds read `.env` at runtime in the main process (`src/main/ai/client.ts`). A user's key
  never goes to the window or the server. Never commit `.env` or put a key in source; the build fails if
  a bundle contains anything shaped like an Anthropic key.
- **AI routes run on the server** (`src/main/ai/routes.ts` is bundled into `server/`), so
  nothing they import may import Electron. Copies of the app from every past release call
  the one deployed server: keep old inputs and outputs working.
- **Tests:** pure logic (grid math, parsing, layout) gets vitest tests next to it as
  `*.test.ts`.

## Releasing

Only when the user asks. Merging to `main` releases nothing.

1. If `server/`, `src/main/ai` or `src/shared/ai.ts` changed since the last release, run
   `pnpm server:deploy` from `main`. Prompt changes reach everyone at this step, with no
   app release needed.
2. Bump `version` in `package.json` (a small PR like any other) and merge it.
3. From an up-to-date `main` checkout with nothing uncommitted, run `pnpm release`. It
   checks, builds and publishes a GitHub release on this repository.
   Installed copies find it within four hours, or at their next launch.

The app isn't signed with an Apple Developer ID, so `src/main/swapApp.ts` replaces it in
place instead of Electron's updater. `SERVER_URL` and `RELEASES_REPO` in
`src/shared/release.ts` are built into every copy already out there, so they can't change.

## Running the app in parallel

- Each worktree's Electron app, when the user runs it, gets its own saved data (its own
  Electron profile, named after the worktree directory), so flows and settings don't mix
  between features. The main checkout uses the default profile, which is the user's.
- Vite moves to the next free port if 5173 is taken, so several `pnpm dev:web` runs can
  coexist; use the URL your own server printed, not 5173. In the browser,
  saved data lives in that origin's localStorage, so it's separate per port but can carry
  over from whoever used the port before; clear it if a stale flow gets in your way. Stop
  your dev server when you're done.
- Only the most recently started app receives CardMirror requests, since they all
  announce themselves under the same bridge session file.

# Debate Autopilot

A Mac app for flowing policy debate rounds. Flows are spreadsheet-style grids you drive from
the keyboard, and Claude can extend cards and match 2AC answers to your blocks.

## Install

1. Download the app for your Mac:
   - [M-series chip (2020 or later)](https://github.com/coderinblack08/debate-autopilot/releases/latest/download/Debate-Autopilot-Apple-Silicon.dmg)
   - [Intel](https://github.com/coderinblack08/debate-autopilot/releases/latest/download/Debate-Autopilot-Intel.dmg)

   Not sure which? Open the Apple menu, then About This Mac.
2. Open the download and drag **Debate Autopilot** into **Applications**. It can't update
   itself from anywhere else.
3. Open it from Applications. The first time, macOS says it can't verify the app, because it
   isn't registered with Apple. Click **Done**, go to **System Settings → Privacy & Security**,
   scroll down, and click **Open Anyway**. You only do this once.

It needs macOS 13 or later.

**Claude features.** Extending cards and matching blocks need an access code, or your own
Anthropic API key from [platform.claude.com](https://platform.claude.com/settings/keys). The app
asks for one when you first open it. To enter or change it later, press ⌘K and choose **Access
code or API key…**. A key stays on your Mac, in a file only your account can read, and the app
uses it to call Anthropic directly, so usage is billed to you. Everything else works without either.

**Updates.** When a new version is ready, a blue **Update** button appears at the bottom of the
window. Press it and the app restarts into the new version with your flows as you left them.

**CardMirror.** To send cards from CardMirror, download
[`plugin.js`](https://github.com/coderinblack08/debate-autopilot/releases/latest/download/plugin.js),
then in CardMirror go to Settings → Plugins → **Load plugin from file…**. CardMirror forgets it
when it restarts, so load it again each time. [More about the plugin](cardmirror-plugin/README.md).

## Build from source

You need Node 22.19 or later and [pnpm](https://pnpm.io) 9.

```sh
pnpm install
echo "ANTHROPIC_API_KEY=your-key" > .env   # optional, for the Claude features
pnpm dev
```

`pnpm check` runs the type checks, tests and builds. [AGENTS.md](AGENTS.md) explains how the
code is laid out and how changes land.

## License and credits

[MIT](LICENSE), except `EBB_SPEC.md`, which is under ebb's MPL-2.0.

Debate Autopilot began from the behavior of [ebb](https://github.com/shreerammodi/ebb) by
shreerammodi, described in [EBB_SPEC.md](EBB_SPEC.md), and it opens ebb's files.

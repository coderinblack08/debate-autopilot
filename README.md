# Debate Autopilot

A Mac app for flowing policy debate rounds. Flows are spreadsheet-style grids you drive from
the keyboard, and Claude can extend cards and match 2AC answers to your blocks.

## Install

Download it for an [M-series Mac](https://github.com/coderinblack08/debate-autopilot/releases/latest/download/Debate-Autopilot-Apple-Silicon.dmg)
or an [Intel Mac](https://github.com/coderinblack08/debate-autopilot/releases/latest/download/Debate-Autopilot-Intel.dmg),
then follow [INSTALL.md](INSTALL.md). It covers the first launch, which macOS blocks until you
allow it, as well as access codes, updates and the CardMirror plugin.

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

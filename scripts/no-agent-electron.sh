#!/bin/sh
# Guard for the scripts that open the Electron desktop app (`pnpm dev`, `pnpm start`).
# Agents must never pop a window up on the user's screen; they check UI in a harness
# browser against `pnpm dev:web` instead (AGENTS.md, section 4). This exits non-zero when
# it detects an agent's shell, so the command after `&&` never runs.
#
# The user's own terminal sets none of these. If one leaks in anyway, run
# `ALLOW_ELECTRON=1 pnpm dev`.

[ -n "$ALLOW_ELECTRON" ] && exit 0

for var in CLAUDECODE AI_AGENT CODEX_SANDBOX CODEX_THREAD_ID CURSOR_AGENT; do
  eval "val=\${$var-}"
  if [ -n "$val" ]; then
    echo "Refusing to open the Electron app: this looks like an agent's shell (\$$var is set)." >&2
    echo "Agents check UI with \`pnpm dev:web\` in a harness browser, never the desktop app (see AGENTS.md)." >&2
    exit 1
  fi
done

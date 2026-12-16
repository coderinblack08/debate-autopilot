/**
 * Replacing the running app with a downloaded one. A Mac app can't swap itself while it's
 * running, so a small shell script outlives it: it waits for the app to quit, moves the new
 * bundle into place, and opens it.
 *
 * Electron's own updater (Squirrel.Mac) does this too, but only for apps signed with an Apple
 * Developer ID, which ours isn't.
 */
import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { dirname } from 'node:path'

// $1 pid to wait for, $2 installed app, $3 new app, $4 command that opens the app.
// The old app is moved aside rather than deleted until the new one is in place, so a failure
// at any point leaves a working app, which is then opened again.
export const SWAP_SCRIPT = `
tries=0
while kill -0 "$1" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -gt 150 ] && exit 1
  sleep 0.2
done
old="$2.old-$$"
if mv "$2" "$old"; then
  if mv "$3" "$2"; then
    rm -rf "$old"
  else
    rm -rf "$2"
    mv "$old" "$2"
  fi
fi
"$4" "$2"
`

/** The .app bundle an executable inside it belongs to, or null if it isn't in one. */
export const bundleOf = (exe: string): string | null => /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe)?.[1] ?? null

/**
 * Whether the app at `bundle` can be replaced: not run straight from the disk image, not a
 * read-only copy macOS made of a downloaded app that was never moved, and in a folder this
 * user can write to.
 */
export function canSwap(bundle: string): boolean {
  if (bundle.startsWith('/Volumes/') || bundle.includes('/AppTranslocation/')) return false
  try {
    accessSync(dirname(bundle), constants.W_OK)
    accessSync(bundle, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** Start the script that swaps `next` in for `bundle` once this process quits. */
export function swapAfterQuit(bundle: string, next: string, pid = process.pid, opener = '/usr/bin/open'): void {
  spawn('/bin/sh', ['-c', SWAP_SCRIPT, 'swap', String(pid), bundle, next, opener], {
    cwd: '/',
    detached: true,
    stdio: 'ignore'
  }).unref()
}

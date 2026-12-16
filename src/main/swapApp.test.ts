import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { bundleOf, canSwap, SWAP_SCRIPT } from './swapApp'

let dir: string
let installed: string
let next: string
let opener: string

const makeApp = (path: string, version: string) => {
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'version'), version)
}
const version = () => readFileSync(join(installed, 'version'), 'utf8')
const opened = () => readFileSync(join(dir, 'opened'), 'utf8').trim()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swap-'))
  installed = join(dir, 'Apps', 'Debate Autopilot.app')
  next = join(dir, 'updates', 'Debate Autopilot.app')
  makeApp(installed, 'old')
  // Stands in for /usr/bin/open: records what it was asked to open.
  opener = join(dir, 'opener')
  writeFileSync(opener, `#!/bin/sh\necho "$1" > "${join(dir, 'opened')}"\n`)
  chmodSync(opener, 0o755)
})

const swap = (pid: number) => spawnSync('/bin/sh', ['-c', SWAP_SCRIPT, 'swap', String(pid), installed, next, opener])

describe('the swap script', () => {
  it('waits for the app to quit, replaces it and opens the new one', () => {
    makeApp(next, 'new')
    const start = Date.now()
    // Started by a shell that exits, so the pid is cleaned up when it ends.
    const pid = Number(spawnSync('/bin/sh', ['-c', 'sleep 0.5 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout)
    swap(pid)
    expect(Date.now() - start).toBeGreaterThan(300)
    expect(version()).toBe('new')
    expect(opened()).toBe(installed)
    expect(readdirSync(join(dir, 'Apps'))).toEqual(['Debate Autopilot.app'])
  })

  it('puts the old app back and opens it when the new one is missing', () => {
    swap(99_999_999)
    expect(version()).toBe('old')
    expect(opened()).toBe(installed)
    expect(readdirSync(join(dir, 'Apps'))).toEqual(['Debate Autopilot.app'])
  })

  it('leaves the old app alone when its folder turns out to be read-only', () => {
    makeApp(next, 'new')
    chmodSync(join(dir, 'Apps'), 0o555)
    expect(canSwap(installed)).toBe(false)
    swap(99_999_999)
    chmodSync(join(dir, 'Apps'), 0o755)
    expect(version()).toBe('old')
    expect(existsSync(next)).toBe(true)
    expect(opened()).toBe(installed)
  })
})

describe('where the app runs from', () => {
  it('finds the bundle around an executable', () => {
    expect(bundleOf('/Applications/Debate Autopilot.app/Contents/MacOS/Debate Autopilot')).toBe('/Applications/Debate Autopilot.app')
    expect(bundleOf('/usr/local/bin/electron')).toBeNull()
  })

  it("won't swap an app on a disk image or a translocated copy", () => {
    expect(canSwap(installed)).toBe(true)
    expect(canSwap('/Volumes/Debate Autopilot/Debate Autopilot.app')).toBe(false)
    expect(canSwap('/private/var/folders/x/AppTranslocation/1/d/Debate Autopilot.app')).toBe(false)
  })
})

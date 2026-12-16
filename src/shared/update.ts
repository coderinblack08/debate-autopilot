/** Updating the app in place: what's published, and what the window shows about it. Pure, so it can be tested. */
import { isObject } from './text'

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'downloading'; version: string }
  /** Downloaded and checked; installing takes a restart. */
  | { kind: 'ready'; version: string }
  /** There's a new version, but this copy can't replace itself, so the button opens the download page. */
  | { kind: 'manual'; version: string }

/** The answer to "Check for updates": where things stand, or why we couldn't find out. */
export type UpdateCheck = { ok: true; current: string; state: UpdateState } | { ok: false; error: string }

export interface UpdateFile {
  name: string
  /** Hex. */
  sha512: string
  size: number
}

/** `latest.json`, attached to every release by scripts/release.mjs. */
export interface UpdateManifest {
  version: string
  /** The zipped app for each Mac architecture. */
  files: Record<string, UpdateFile>
}

const VERSION = /^\d+\.\d+\.\d+$/

/** Read a downloaded manifest, or null if it isn't one. Names and versions end up in URLs and paths, so they're strict. */
export function parseManifest(raw: unknown): UpdateManifest | null {
  if (!isObject(raw) || typeof raw.version !== 'string' || !VERSION.test(raw.version) || !isObject(raw.files)) return null
  const files: Record<string, UpdateFile> = {}
  for (const [arch, f] of Object.entries(raw.files)) {
    if (!isObject(f) || typeof f.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$/.test(f.name)) return null
    if (typeof f.sha512 !== 'string' || !/^[0-9a-f]{128}$/.test(f.sha512)) return null
    if (typeof f.size !== 'number' || !(f.size > 0)) return null
    files[arch] = { name: f.name, sha512: f.sha512, size: f.size }
  }
  return { version: raw.version, files }
}

/** Whether version `a` is later than `b`. Both are plain `major.minor.patch`. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < 3; i++) {
    const diff = (x![i] ?? 0) - (y![i] ?? 0)
    if (diff !== 0) return diff > 0
  }
  return false
}

/** What the app says after "Check for updates". */
export function checkMessage(check: UpdateCheck): string {
  if (!check.ok) return check.error
  const { state } = check
  if (state.kind === 'idle') return `You have the latest version (${check.current}).`
  if (state.kind === 'downloading') return `Downloading version ${state.version}. An Update button will appear when it's ready.`
  return `Version ${state.version} is ready. Press Update to install it.`
}

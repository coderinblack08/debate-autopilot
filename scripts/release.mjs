#!/usr/bin/env node
/**
 * Publish the version in package.json: build the Mac apps from main and attach them to a
 * GitHub release on this repository, where installed copies look for updates.
 *
 *   pnpm release             build, check and publish
 *   pnpm release --dry-run   everything but publishing; works from any branch
 *
 * Bump "version" in package.json and merge that first. If server/ or src/main/ai changed
 * too, run `pnpm server:deploy` before this, so the new app never meets an old server.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dryRun = process.argv.includes('--dry-run')
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' })
const read = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const stop = (message) => {
  console.error(message)
  process.exit(1)
}

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const repo = /RELEASES_REPO = '([^']+)'/.exec(readFileSync('src/shared/release.ts', 'utf8'))?.[1]
if (!repo) stop("Couldn't find RELEASES_REPO in src/shared/release.ts.")
if (!/^\d+\.\d+\.\d+$/.test(version)) stop(`package.json's version has to look like 1.2.3, not ${version}.`)
const tag = `v${version}`

if (!dryRun) {
  read('git', 'fetch', 'origin', 'main')
  if (read('git', 'status', '--porcelain')) stop('Commit or stash your changes first.')
  if (read('git', 'rev-parse', 'HEAD') !== read('git', 'rev-parse', 'origin/main')) {
    stop('Releases come from main: check out the latest origin/main first.')
  }
  const tags = JSON.parse(read('gh', 'release', 'list', '--repo', repo, '--json', 'tagName', '--limit', '1000'))
  if (tags.some((t) => t.tagName === tag)) stop(`${tag} is already out. Bump "version" in package.json.`)
}

run('pnpm', 'check')
rmSync('dist', { recursive: true, force: true })
run('pnpm', 'run', 'package')

// Check each zip as an installed copy will: unzipped, every file has to match the app's seal.
const files = {}
for (const arch of ['arm64', 'x64']) {
  const name = `Debate-Autopilot-${version}-${arch}.zip`
  const dir = mkdtempSync(join(tmpdir(), 'release-'))
  run('/usr/bin/ditto', '-xk', join('dist', name), dir)
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', join(dir, 'Debate Autopilot.app'))
  rmSync(dir, { recursive: true })
  const bytes = readFileSync(join('dist', name))
  files[arch] = { name, sha512: createHash('sha512').update(bytes).digest('hex'), size: bytes.length }
}
writeFileSync('dist/latest.json', JSON.stringify({ version, files }, null, 2) + '\n')

// Under names that don't change, so there's one link to share. And the CardMirror plugin,
// which CardMirror installs from a repository's latest release by these names.
copyFileSync(`dist/Debate-Autopilot-${version}-arm64.dmg`, 'dist/Debate-Autopilot-Apple-Silicon.dmg')
copyFileSync(`dist/Debate-Autopilot-${version}-x64.dmg`, 'dist/Debate-Autopilot-Intel.dmg')
const assets = [
  'dist/Debate-Autopilot-Apple-Silicon.dmg',
  'dist/Debate-Autopilot-Intel.dmg',
  ...Object.values(files).map((f) => join('dist', f.name)),
  'dist/latest.json',
  'cardmirror-plugin/cardmirror-plugin.json',
  'cardmirror-plugin/plugin.js'
]

const notes = `**Mac with an M-series chip:** \`Debate-Autopilot-Apple-Silicon.dmg\`
**Older Intel Mac:** \`Debate-Autopilot-Intel.dmg\`

See the [install steps](https://github.com/${repo}/blob/main/INSTALL.md). If you already have the app, press **Update** when it appears.`

if (dryRun) {
  console.log(`\nDry run: ${tag} is ready in dist/ but not published.\n${assets.join('\n')}`)
} else {
  // Uploaded as a draft and then published, so no one can find a release with files missing.
  // Publishing is also what creates the tag, on the commit these were built from.
  const commit = read('git', 'rev-parse', 'HEAD')
  run('gh', 'release', 'create', tag, '--repo', repo, '--title', `Debate Autopilot ${version}`, '--notes', notes, '--target', commit, '--draft')
  // One at a time: all at once, a slow connection starves some until GitHub drops them.
  for (const asset of assets) {
    for (let tries = 3; ; tries--) {
      try {
        run('gh', 'release', 'upload', tag, asset, '--repo', repo, '--clobber')
        break
      } catch (error) {
        if (tries === 1) throw error
        console.error(`Uploading ${asset} failed. Trying again.`)
      }
    }
  }
  run('gh', 'release', 'edit', tag, '--repo', repo, '--draft=false', '--latest')
  console.log(`\nPublished: https://github.com/${repo}/releases/tag/${tag}`)
}

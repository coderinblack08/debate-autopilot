/**
 * The cardmirror-bridge endpoint: how CardMirror (the card editor) and this app find and
 * talk to each other on one machine.
 *
 * Each app announces itself in a shared per-user directory with two files: an identity
 * file that persists (so the app stays selectable while closed) and a session file with
 * this launch's port and token (deleted on quit). Everything goes over loopback HTTP with
 * the target's token in `X-Bridge-Token`. The contract is CardMirror's plugin API v1,
 * sections 4 and 5.
 *
 * Inbound, the CardMirror plugin posts `/flow` (write extracted items into the active
 * flow) and `/reveal` (select the cells a passage produced). Both need the flows, which
 * live in the renderer, so they're forwarded over IPC and the renderer's answer is relayed.
 * Outbound, `jumpToSource` posts a cell's provenance token to CardMirror's `/jump`.
 */
import { app, BrowserWindow, ipcMain } from 'electron'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { promises as fs, readFileSync, unlinkSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BridgeReply, JumpResult } from '../shared/bridge'

/** Our id in the bridge directory, and what we send as `X-App-Id`. */
const APP_ID = 'debate-autopilot'
const SCHEMA = 1
const MAX_BODY_BYTES = 4 * 1024 * 1024
const MAX_HANDSHAKE_BYTES = 64 * 1024
/** CardMirror gives a flow app 3s to answer; fail on our own terms a little before that. */
const RENDERER_TIMEOUT_MS = 2500
const JUMP_TIMEOUT_MS = 3000

interface Session {
  port: number
  token: string
  pid: number
}

function bridgeDir(): string {
  if (process.env.CARDMIRROR_BRIDGE_DIR) return process.env.CARDMIRROR_BRIDGE_DIR
  if (process.platform === 'linux') {
    return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'cardmirror-bridge')
  }
  return join(app.getPath('appData'), 'cardmirror-bridge')
}

const sessionPath = () => join(bridgeDir(), `${APP_ID}.session.json`)

/** Session tokens are secrets, so the files are owner-only and never visible half-written. */
async function writeFileAtomic(path: string, data: unknown) {
  const tmp = `${path}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  await fs.rename(tmp, path)
}

async function announce(port: number, token: string) {
  const dir = bridgeDir()
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  await fs.chmod(dir, 0o700).catch(() => {})
  await writeFileAtomic(join(dir, `${APP_ID}.json`), {
    schema: SCHEMA,
    app: APP_ID,
    appVersion: app.getVersion(),
    kind: 'flow'
  })
  await writeFileAtomic(sessionPath(), { port, token, pid: process.pid } satisfies Session)
}

// --- inbound ---------------------------------------------------------------

function tokenMatches(header: string | string[] | undefined, token: string): boolean {
  if (typeof header !== 'string') return false
  const a = Buffer.from(header)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'))
        req.destroy()
      } else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const waiting = new Map<string, (reply: BridgeReply) => void>()

/** Hand a request to the renderer, which owns the flows, and wait for its answer. */
function askRenderer(route: string, body: unknown): Promise<BridgeReply> {
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (!win) return Promise.resolve({ status: 200, body: { ok: false, error: 'no-window' } })
  return new Promise((resolve) => {
    const id = randomBytes(8).toString('hex')
    const timer = setTimeout(() => {
      waiting.delete(id)
      resolve({ status: 504, body: { ok: false, error: 'timeout' } })
    }, RENDERER_TIMEOUT_MS)
    waiting.set(id, (reply) => {
      clearTimeout(timer)
      waiting.delete(id)
      resolve(reply)
    })
    win.webContents.send('bridge:request', { id, route, body })
  })
}

/** Reveal is the user asking to see the flow, so it brings the window forward. Sends don't. */
function bringToFront() {
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  app.focus({ steal: true })
  win.focus()
}

async function handle(req: IncomingMessage, res: ServerResponse, token: string) {
  // A request carrying Origin or Referer came from a browser page, which has no business here.
  if (req.headers.origin || req.headers.referer || !tokenMatches(req.headers['x-bridge-token'], token)) {
    return send(res, 403, { ok: false, error: 'unauthorized' })
  }
  if (req.method === 'GET' && req.url === '/ping') {
    return send(res, 200, { ok: true, app: APP_ID, appVersion: app.getVersion(), schema: SCHEMA })
  }
  if (req.method === 'POST' && (req.url === '/flow' || req.url === '/reveal')) {
    let body: unknown
    try {
      body = JSON.parse(await readBody(req))
    } catch {
      return send(res, 400, { ok: false, error: 'bad-request' })
    }
    const reply = await askRenderer(req.url, body)
    if (req.url === '/reveal' && typeof reply.body.matches === 'number' && reply.body.matches > 0) {
      bringToFront()
    }
    return send(res, reply.status, reply.body)
  }
  send(res, 404, { ok: false, error: 'bad-request' })
}

// --- outbound --------------------------------------------------------------

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    if ((await fs.stat(path)).size > MAX_HANDSHAKE_BYTES) return null
    const parsed: unknown = JSON.parse(await fs.readFile(path, 'utf8'))
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function asSession(obj: Record<string, unknown> | null): Session | null {
  if (!obj) return null
  const { port, token, pid } = obj
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null
  if (typeof token !== 'string' || !token) return null
  return { port, token, pid: typeof pid === 'number' ? pid : 0 }
}

async function cardmirrorSession(): Promise<Session | null> {
  const dir = bridgeDir()
  return (
    asSession(await readJson(join(dir, 'cardmirror.session.json'))) ??
    // Builds from before the identity/session split kept port and token in the one file.
    asSession(await readJson(join(dir, 'cardmirror.json')))
  )
}

/**
 * A session file whose writer is dead is stale, and whatever answers that port now isn't
 * CardMirror, so don't send it a token. kill(pid, 0) only probes; EPERM means it exists.
 */
function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export async function jumpToSource(source: string): Promise<JumpResult> {
  const session = await cardmirrorSession()
  if (!session || !pidAlive(session.pid)) return { ok: false, error: 'not-running' }
  let data: Record<string, unknown>
  try {
    const res = await fetch(`http://127.0.0.1:${session.port}/jump`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': session.token,
        'X-App-Id': APP_ID
      },
      body: JSON.stringify({ source }),
      signal: AbortSignal.timeout(JUMP_TIMEOUT_MS)
    })
    data = (await res.json()) as Record<string, unknown>
  } catch (err) {
    const name = (err as { name?: string }).name
    return { ok: false, error: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'not-running' }
  }
  if (data?.ok === true) return data.pending === 'consent' ? { ok: true, pending: true } : { ok: true }
  return {
    ok: false,
    error: typeof data?.error === 'string' ? data.error : 'internal',
    ...(typeof data?.docTitle === 'string' ? { docTitle: data.docTitle } : {})
  }
}

// --- lifecycle -------------------------------------------------------------

/**
 * Start the endpoint and announce it. The integration is never a hard dependency, so a
 * failure here leaves the app working and just undiscoverable for this session.
 */
export function startBridge() {
  ipcMain.on('bridge:response', (_e, reply: { id: string } & BridgeReply) => {
    waiting.get(reply.id)?.({ status: reply.status, body: reply.body })
  })
  ipcMain.handle('bridge:jump', (_e, source: string) => jumpToSource(source))

  const token = randomBytes(24).toString('base64url')
  const server = createServer((req, res) => {
    handle(req, res, token).catch(() => send(res, 500, { ok: false, error: 'internal' }))
  })
  server.on('error', (err) => console.warn('[bridge] server error:', err.message))
  // Loopback only, on whatever port is free; the session file tells CardMirror which one.
  server.listen(0, '127.0.0.1', () => {
    const address = server.address()
    if (!address || typeof address === 'string') return
    announce(address.port, token).catch((err) => console.warn('[bridge] could not announce:', err.message))
  })

  // Only the session half goes away on quit; the identity file is what keeps a closed
  // app listed in CardMirror. A second instance launched later owns the file by then, so
  // leave it alone unless it still names this process.
  app.on('will-quit', () => {
    server.close()
    try {
      const current = JSON.parse(readFileSync(sessionPath(), 'utf8')) as Partial<Session>
      if (current.pid === process.pid) unlinkSync(sessionPath())
    } catch {
      // never written, or already gone
    }
  })
}

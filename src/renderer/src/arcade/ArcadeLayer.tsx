import { useEffect, useRef, useState } from 'react'
import { speechesFor, speechSide, type Flow } from '@/lib/flows'
import type { Pos } from '@/lib/grid'
import { drawAbomination } from './draw'
import {
  CELLS_PER_LEVEL,
  COMBO_WINDOW_MS,
  diffRows,
  INITIAL,
  keysPerMinute,
  play,
  rankFor,
  SLAY_POINTS,
  unanswered,
  type GameState,
  type Shout
} from './game'
import { makeAbomination, SPRITE, type Abomination } from './sprites'
import { sfx } from './sfx'

interface Props {
  /** The open flow, or null when the file has none. */
  flow: Flow | null
  /** The grid's active cell, read when the cursor may have moved. */
  getActive: () => Pos | undefined
}

/** Height of the arena strip along the bottom of the window (also in arcade.css). */
const ARENA = 76
const MAX_MONSTERS = 14
const SCALE = 3
const BEST_KEY = 'debate-autopilot:arcade-best'

interface Monster {
  a: Abomination
  x: number
  dir: 1 | -1
  speed: number
  /** 0..1 while rising out of the floor. */
  rise: number
  phase: number
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
  color: string
  size: number
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const readBest = () => {
  try {
    return Number(localStorage.getItem(BEST_KEY)) || 0
  } catch {
    return 0
  }
}

/** The palette a side's effects burst in. */
const SIDE_COLORS = { aff: ['#4de1ff', '#7aa8ff', '#ffffff'], neg: ['#ff5ea8', '#ff9a5e', '#ffffff'] }

/**
 * Arcade mode inside an open flow file: the arena along the bottom (score, combo, level,
 * keys per minute, rank, and an abomination for every argument still waiting on an answer
 * in the column you're flowing), shouts for what you just did, sparks on every keystroke,
 * and a READY / GO when the file opens. It only watches: nothing here changes the flow,
 * takes focus or swallows a key.
 */
export function ArcadeLayer({ flow, getActive }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [game, setGame] = useState<GameState>(INITIAL)
  const gameRef = useRef(game)
  const [shouts, setShouts] = useState<(Shout & { id: number })[]>([])
  const [banner, setBanner] = useState<{ id: number; text: string } | null>(null)
  const [intro, setIntro] = useState<'ready' | 'go' | null>(null)
  const [kpm, setKpm] = useState(0)
  const [garbage, setGarbage] = useState(0)
  const [best, setBest] = useState(readBest)
  const ids = useRef(0)

  const monsters = useRef<Monster[]>([])
  const particles = useRef<Particle[]>([])
  const keys = useRef<number[]>([])
  const seen = useRef<{ id: string | null; rows: Flow['rows'] }>({ id: flow?.id ?? null, rows: flow?.rows ?? [] })
  const flowRef = useRef(flow)
  flowRef.current = flow
  const column = useRef<number | null>(null)

  // --- Effects helpers ------------------------------------------------------

  const burst = (x: number, y: number, colors: string[], n: number, power = 1) => {
    if (reducedMotion()) return
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const v = (60 + Math.random() * 260) * power
      const max = 0.5 + Math.random() * 0.6
      particles.current.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 80 * power,
        life: max,
        max,
        color: colors[i % colors.length],
        size: 2 + Math.random() * 3
      })
    }
  }

  const cellEl = (r: number, c: number) => document.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`)

  const shake = (strength: number) => {
    if (reducedMotion()) return
    const root = document.getElementById('root')
    root?.animate(
      Array.from({ length: 6 }, (_, i) => ({
        transform: i === 5 ? 'none' : `translate(${(Math.random() - 0.5) * strength}px, ${(Math.random() - 0.5) * strength}px)`
      })),
      { duration: 280, easing: 'linear' }
    )
  }

  const shout = (list: Shout[]) => {
    if (list.length === 0) return
    const tier = Math.max(...list.map((s) => s.tier))
    setShouts((old) => [...list.map((s) => ({ ...s, id: ++ids.current })), ...old].slice(0, 3))
    if (tier >= 3) {
      sfx.big()
      shake(14)
      burst(window.innerWidth / 2, window.innerHeight * 0.3, ['#ffe14d', '#ff5ea8', '#4de1ff', '#ffffff'], 80, 1.6)
    } else if (tier >= 2) {
      sfx.shout()
      shake(6)
    }
  }

  const setGameState = (next: GameState) => {
    gameRef.current = next
    setGame(next)
    if (next.score > readBest()) {
      try {
        localStorage.setItem(BEST_KEY, String(next.score))
      } catch {
        // No storage: the best score just won't stick.
      }
      setBest(next.score)
    }
  }

  /** Line the monsters up with the dropped arguments, slaying or spawning the difference. */
  const muster = (count: number, slay: boolean) => {
    const list = monsters.current
    const target = Math.min(count, MAX_MONSTERS)
    const floor = window.innerHeight - 10
    let slain = 0
    while (list.length > target) {
      const m = list.splice(Math.floor(Math.random() * list.length), 1)[0]
      if (slay) {
        slain++
        const size = SPRITE * SCALE
        burst(m.x + size / 2, floor - size / 2, [`hsl(${m.a.hue} 90% 60%)`, '#ffffff', '#ffe14d'], 36, 1.1)
      }
    }
    while (list.length < target) {
      list.push({
        a: makeAbomination(Math.floor(Math.random() * 1e9)),
        x: 40 + Math.random() * Math.max(100, window.innerWidth * 0.55),
        dir: Math.random() < 0.5 ? 1 : -1,
        speed: 14 + Math.random() * 30,
        rise: 0,
        phase: Math.random() * 10
      })
    }
    if (slain > 0) {
      sfx.slay()
      const g = gameRef.current
      setGameState({ ...g, score: g.score + slain * SLAY_POINTS })
      shout([{ text: slain > 1 ? `${slain}× SLAIN` : 'SLAIN', sub: `+${slain * SLAY_POINTS}`, tier: slain > 2 ? 3 : 2 }])
    }
    setGarbage(count)
  }

  /** Recount the dropped arguments: those in the column left of the cursor with no answer yet. */
  const recount = (slay: boolean) => {
    const f = flowRef.current
    const at = getActive()
    if (!f || !at) return muster(0, false)
    const col = at.c - 1
    // Moving to another column swaps the monsters out quietly; only answering slays them.
    const sameColumn = column.current === col
    column.current = col
    muster(col < 0 ? 0 : unanswered(f.rows, speechesFor(f.side), col), slay && sameColumn)
  }

  // --- READY / GO, once the loading screen (if any) is out of the way --------

  useEffect(() => {
    document.documentElement.setAttribute('data-arcade-arena', '')
    let timers: number[] = []
    const run = () => {
      setIntro('ready')
      sfx.ready()
      timers = [
        window.setTimeout(() => {
          setIntro('go')
          sfx.go()
        }, 700),
        window.setTimeout(() => setIntro(null), 1300)
      ]
    }
    const onBooted = () => {
      if (!document.documentElement.hasAttribute('data-arcade-booting')) run()
    }
    if (document.documentElement.hasAttribute('data-arcade-booting')) window.addEventListener('arcade:booted', onBooted)
    else run()
    return () => {
      document.documentElement.removeAttribute('data-arcade-arena')
      window.removeEventListener('arcade:booted', onBooted)
      timers.forEach(clearTimeout)
    }
  }, [])

  // --- Watching the flow ----------------------------------------------------

  useEffect(() => {
    const prev = seen.current
    seen.current = { id: flow?.id ?? null, rows: flow?.rows ?? [] }
    if (!flow) return muster(0, false)
    if (prev.id !== flow.id) {
      // Another flow: a new stage, nothing scored for the switch itself.
      setBanner({ id: ++ids.current, text: flow.name })
      column.current = null
      requestAnimationFrame(() => recount(false))
      return
    }
    if (prev.rows === flow.rows) return
    const speeches = speechesFor(flow.side)
    const events = diffRows(prev.rows, flow.rows, speeches)
    const out = play(gameRef.current, events, Date.now())
    if (out.state !== gameRef.current) setGameState(out.state)
    for (const e of events) {
      if (e.kind !== 'cell' && e.kind !== 'extend' && e.kind !== 'highlight') continue
      const el = cellEl(e.r, e.c)
      if (!el) continue
      const box = el.getBoundingClientRect()
      burst(box.left + box.width / 2, box.top + box.height / 2, SIDE_COLORS[speechSide(speeches[e.c])], 22)
      el.setAttribute('data-arcade-flash', '')
      setTimeout(() => el.removeAttribute('data-arcade-flash'), 260)
    }
    if (events.some((e) => e.kind === 'cell')) sfx.cell(out.state.combo)
    shout(out.shouts)
    recount(true)
  }, [flow?.id, flow?.rows])

  // Cursor moves change which column's arguments are waiting.
  useEffect(() => {
    const onMove = () => requestAnimationFrame(() => recount(false))
    window.addEventListener('keyup', onMove)
    window.addEventListener('mouseup', onMove)
    return () => {
      window.removeEventListener('keyup', onMove)
      window.removeEventListener('mouseup', onMove)
    }
  }, [])

  // Every keystroke in the grid sparks off the active cell.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const editor = e.target instanceof HTMLElement && e.target.closest('[data-grid-editor]')
      if (!editor || e.metaKey || e.ctrlKey || (e.key.length !== 1 && e.key !== 'Backspace')) return
      const now = performance.now()
      keys.current = [...keys.current.filter((t) => now - t < 10_000), now]
      sfx.key()
      const box = (editor as HTMLElement).getBoundingClientRect()
      const f = flowRef.current
      const at = getActive()
      const side = f && at ? speechSide(speechesFor(f.side)[at.c]) : 'aff'
      burst(box.left + 8 + Math.random() * Math.max(10, box.width - 16), box.bottom - 2, SIDE_COLORS[side], 4, 0.45)
    }
    window.addEventListener('keydown', onKey, true)
    const timer = setInterval(() => setKpm(keysPerMinute(keys.current, performance.now())), 500)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      clearInterval(timer)
    }
  }, [])

  // Expire the combo when its window runs out.
  useEffect(() => {
    if (game.combo === 0) return
    const timer = setTimeout(() => {
      if (gameRef.current.lastCellAt === game.lastCellAt) setGameState({ ...gameRef.current, combo: 0, backToBack: 0 })
    }, COMBO_WINDOW_MS)
    return () => clearTimeout(timer)
  }, [game.lastCellAt])

  // --- The FX canvas: particles everywhere, monsters in the arena ----------

  useEffect(() => {
    const c = canvas.current!
    const g = c.getContext('2d')
    if (!g) return
    let frame = 0
    let last = performance.now()
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const dpr = window.devicePixelRatio || 1
      const w = window.innerWidth
      const h = window.innerHeight
      if (c.width !== w * dpr || c.height !== h * dpr) {
        c.width = w * dpr
        c.height = h * dpr
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)

      const size = SPRITE * SCALE
      const floor = h - 10
      const right = w - 430 // the stats panel owns the right of the arena
      for (const m of monsters.current) {
        m.rise = Math.min(1, m.rise + dt * 2.5)
        m.x += m.dir * m.speed * dt
        if (m.x < 150) m.dir = 1
        if (m.x > Math.max(200, right - size)) m.dir = -1
        m.phase += dt * (3 + m.speed / 12)
        const hop = Math.abs(Math.sin(m.phase)) * 3
        const y = floor - size * m.rise - hop
        g.save()
        g.beginPath()
        g.rect(0, h - ARENA, w, ARENA)
        g.clip()
        if (m.dir < 0) {
          g.translate(m.x * 2 + size, 0)
          g.scale(-1, 1)
        }
        drawAbomination(g, m.a, Math.floor(m.phase) % 2 ? 1 : 0, m.x, y, SCALE)
        g.restore()
      }

      const ps = particles.current
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i]
        p.life -= dt
        if (p.life <= 0) {
          ps.splice(i, 1)
          continue
        }
        p.vy += 520 * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        g.globalAlpha = Math.max(0, p.life / p.max)
        g.fillStyle = p.color
        g.fillRect(p.x, p.y, p.size, p.size)
      }
      g.globalAlpha = 1
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])

  const xp = (game.cells % CELLS_PER_LEVEL) / CELLS_PER_LEVEL
  const rank = rankFor(game.score)

  return (
    <>
      <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 z-[45] size-full" />

      <div aria-live="polite" className="arcade-shouts pointer-events-none fixed inset-x-0 top-[22%] z-[46] flex flex-col items-center">
        {shouts.map((s) => (
          <div
            key={s.id}
            data-tier={s.tier}
            className="arcade-shout"
            onAnimationEnd={() => setShouts((list) => list.filter((x) => x.id !== s.id))}
          >
            <div className="arcade-shout-text" data-text={s.text}>
              {s.text}
            </div>
            {s.sub && <div className="arcade-shout-sub">{s.sub}</div>}
          </div>
        ))}
      </div>

      {banner && (
        <div
          key={banner.id}
          className="arcade-banner pointer-events-none fixed inset-x-0 top-[40%] z-[46] flex justify-center"
          onAnimationEnd={() => setBanner(null)}
        >
          <div>
            <span>STAGE</span> {banner.text}
          </div>
        </div>
      )}

      {intro && (
        <div className="arcade-intro pointer-events-none fixed inset-0 z-[47] flex items-center justify-center" data-phase={intro}>
          <div key={intro} className="arcade-intro-text" data-text={intro === 'ready' ? 'READY' : 'GO!'}>
            {intro === 'ready' ? 'READY' : 'GO!'}
          </div>
        </div>
      )}

      <div data-arcade-hud className="arcade-arena pointer-events-none fixed inset-x-0 bottom-0 z-[44] flex items-stretch" style={{ height: ARENA }}>
        <div className="arcade-incoming" data-danger={garbage >= 6 || undefined}>
          <div className="arcade-label">Dropped</div>
          <div className="arcade-big tabular-nums">{garbage}</div>
          <div className="arcade-meter" aria-hidden>
            {Array.from({ length: 10 }, (_, i) => (
              <span key={i} data-on={i < garbage || undefined} />
            ))}
          </div>
        </div>
        <div className="flex-1" />
        <div className="arcade-stats">
          <div className="arcade-stat">
            <div className="arcade-label">Combo</div>
            <div className="arcade-big tabular-nums" data-hot={game.combo >= 5 || undefined}>
              {game.combo > 1 ? `${game.combo}×` : '—'}
            </div>
            {game.combo > 0 && <div key={game.lastCellAt} className="arcade-drain" style={{ animationDuration: `${COMBO_WINDOW_MS}ms` }} />}
          </div>
          <div className="arcade-stat">
            <div className="arcade-label">KPM</div>
            <div className="arcade-big tabular-nums">{kpm}</div>
          </div>
          <div className="arcade-stat">
            <div className="arcade-label">Level {game.level}</div>
            <div className="arcade-xp">
              <span style={{ width: `${xp * 100}%` }} />
            </div>
            <div className="arcade-label opacity-70">{game.cells} args</div>
          </div>
          <div className="arcade-stat arcade-score">
            <div className="arcade-label">Score · Best {Math.max(best, game.score).toLocaleString()}</div>
            <div className="arcade-big tabular-nums">{game.score.toLocaleString()}</div>
          </div>
          <div className="arcade-rank" data-rank={rank}>
            {rank}
          </div>
        </div>
      </div>
    </>
  )
}

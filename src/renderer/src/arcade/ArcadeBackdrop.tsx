import { useEffect, useRef } from 'react'

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A falling piece: a few connected cells, drifting down behind the app. */
interface Piece {
  x: number
  y: number
  speed: number
  hue: number
  cells: [number, number][]
}

const CELL = 22

/** Grow a connected shape of 1-5 cells from (0,0). */
function shape(rand: () => number): [number, number][] {
  const cells: [number, number][] = [[0, 0]]
  const n = 1 + Math.floor(rand() * 5)
  while (cells.length < n) {
    const [x, y] = cells[Math.floor(rand() * cells.length)]
    const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rand() * 4)]
    if (!cells.some(([cx, cy]) => cx === x + dx && cy === y + dy)) cells.push([x + dx, y + dy])
  }
  return cells
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Arcade mode's world behind the app: a night-sky gradient, a neon floor grid rushing toward
 * the viewer, and translucent blocks falling past. The app's surfaces are see-through in
 * arcade mode, so this shows between the cells.
 */
export function ArcadeBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current!
    const g = canvas.getContext('2d')
    if (!g) return
    const rand = rng(Date.now())
    let w = 0
    let h = 0
    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      w = window.innerWidth
      h = window.innerHeight
      canvas.width = w * dpr
      canvas.height = h * dpr
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const spawn = (anywhere: boolean): Piece => ({
      x: rand() * w,
      y: anywhere ? rand() * h : -CELL * 4,
      speed: 18 + rand() * 50,
      hue: [190, 300, 330, 50, 140, 260][Math.floor(rand() * 6)],
      cells: shape(rand)
    })
    const pieces = Array.from({ length: 26 }, () => spawn(true))
    const stars = Array.from({ length: 90 }, () => ({ x: rand(), y: rand() * 0.6, p: rand() * Math.PI * 2 }))

    let last = performance.now()
    let frame = 0
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const dark = document.documentElement.classList.contains('dark')

      const sky = g.createLinearGradient(0, 0, 0, h)
      if (dark) {
        sky.addColorStop(0, '#07041a')
        sky.addColorStop(0.6, '#1a0938')
        sky.addColorStop(1, '#3a0d4f')
      } else {
        sky.addColorStop(0, '#e9f3ff')
        sky.addColorStop(0.6, '#f6e8ff')
        sky.addColorStop(1, '#ffd9ef')
      }
      g.fillStyle = sky
      g.fillRect(0, 0, w, h)

      if (dark) {
        for (const s of stars) {
          g.globalAlpha = 0.35 + 0.35 * Math.sin(now / 700 + s.p)
          g.fillStyle = '#ffffff'
          g.fillRect(s.x * w, s.y * h, 2, 2)
        }
        g.globalAlpha = 1
      }

      // Floor grid: rows rush toward the viewer, columns converge on the horizon.
      const horizon = h * 0.62
      const vx = w / 2
      g.strokeStyle = dark ? 'rgba(255, 60, 220, 0.28)' : 'rgba(160, 60, 255, 0.18)'
      g.lineWidth = 1
      const t = (now / 1400) % 1
      for (let i = 0; i < 14; i++) {
        const z = (i + t) / 14
        const y = horizon + (h - horizon) * z * z
        g.beginPath()
        g.moveTo(0, y)
        g.lineTo(w, y)
        g.stroke()
      }
      for (let i = -16; i <= 16; i++) {
        g.beginPath()
        g.moveTo(vx + i * 18, horizon)
        g.lineTo(vx + i * w * 0.18, h)
        g.stroke()
      }
      const glow = g.createLinearGradient(0, horizon - 40, 0, horizon + 8)
      const tint = dark ? '0, 240, 255' : '255, 120, 200'
      glow.addColorStop(0, `rgba(${tint}, 0)`)
      glow.addColorStop(1, `rgba(${tint}, 0.35)`)
      g.fillStyle = glow
      g.fillRect(0, horizon - 40, w, 48)

      // Falling blocks, each cell a bevelled square.
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i]
        p.y += p.speed * dt
        if (p.y > h + CELL) pieces[i] = spawn(false)
        for (const [cx, cy] of p.cells) {
          const x = Math.round(p.x + cx * CELL)
          const y = Math.round(p.y + cy * CELL)
          g.fillStyle = `hsla(${p.hue}, 95%, ${dark ? 60 : 62}%, ${dark ? 0.22 : 0.28})`
          g.fillRect(x, y, CELL - 2, CELL - 2)
          g.fillStyle = `hsla(${p.hue}, 100%, 85%, ${dark ? 0.25 : 0.4})`
          g.fillRect(x, y, CELL - 2, 3)
        }
      }

      if (!reducedMotion()) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', resize)
    }
  }, [])

  return <canvas ref={ref} aria-hidden data-arcade-backdrop className="pointer-events-none fixed inset-0 -z-10 size-full" />
}

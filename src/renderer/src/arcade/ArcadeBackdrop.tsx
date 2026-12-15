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

/** A glowing mote drifting up from the floor. */
interface Mote {
  x: number
  y: number
  speed: number
  drift: number
  size: number
  hue: number
  phase: number
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Arcade mode's world behind the app: a synthwave sky with a striped sun on the horizon, a
 * neon floor grid rushing toward the viewer, and glowing motes drifting up. The app's surfaces are see-through in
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

    const spawn = (anywhere: boolean): Mote => ({
      x: rand() * w,
      y: anywhere ? rand() * h : h + 10,
      speed: 12 + rand() * 40,
      drift: (rand() - 0.5) * 20,
      size: 1 + rand() * 2.5,
      hue: [190, 300, 330, 280][Math.floor(rand() * 4)],
      phase: rand() * Math.PI * 2
    })
    const motes = Array.from({ length: 70 }, () => spawn(true))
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

      const horizon = h * 0.62

      // The sun: a gradient disc sinking into the horizon, cut by widening bands.
      const r = Math.min(w, h) * 0.22
      const sun = g.createLinearGradient(0, horizon - r, 0, horizon)
      sun.addColorStop(0, dark ? '#ffe14d' : '#ffc94d')
      sun.addColorStop(0.55, dark ? '#ff6a9a' : '#ff7ab0')
      sun.addColorStop(1, dark ? '#c41fd6' : '#d56bff')
      g.save()
      g.globalAlpha = dark ? 0.85 : 0.7
      g.shadowColor = dark ? '#ff4fd8' : '#ff9ad6'
      g.shadowBlur = 60
      g.beginPath()
      g.arc(w / 2, horizon, r, Math.PI, 0)
      g.fillStyle = sun
      g.fill()
      g.restore()
      g.fillStyle = dark ? '#1a0938' : '#f6e8ff'
      g.save()
      g.beginPath()
      g.arc(w / 2, horizon, r + 1, Math.PI, 0)
      g.clip()
      const top = horizon - r * 0.6
      const step = r * 0.1
      for (let y = top + ((now / 60) % step); y < horizon; y += step) {
        const k = (y - top) / (horizon - top)
        g.fillRect(w / 2 - r - 2, y, r * 2 + 4, 1 + k * step * 0.55)
      }
      g.restore()

      // Floor grid: rows rush toward the viewer, columns converge on the horizon.
      // A solid floor first, so the sun sets behind it.
      g.fillStyle = dark ? '#1a0938' : '#f6e8ff'
      g.fillRect(0, horizon, w, h - horizon)
      const floor = g.createLinearGradient(0, horizon, 0, h)
      floor.addColorStop(0, dark ? '#1a0938' : '#f6e8ff')
      floor.addColorStop(1, dark ? '#3a0d4f' : '#ffd9ef')
      g.fillStyle = floor
      g.fillRect(0, horizon, w, h - horizon)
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

      // Motes: soft glowing dots rising and swaying.
      for (let i = 0; i < motes.length; i++) {
        const m = motes[i]
        m.y -= m.speed * dt
        m.x += Math.sin(now / 900 + m.phase) * m.drift * dt
        if (m.y < -10) motes[i] = spawn(false)
        g.globalAlpha = (dark ? 0.55 : 0.45) * (0.6 + 0.4 * Math.sin(now / 400 + m.phase))
        g.shadowColor = `hsl(${m.hue} 100% 65%)`
        g.shadowBlur = 10
        g.fillStyle = `hsl(${m.hue} 100% ${dark ? 75 : 60}%)`
        g.beginPath()
        g.arc(m.x, m.y, m.size, 0, Math.PI * 2)
        g.fill()
      }
      g.globalAlpha = 1
      g.shadowBlur = 0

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

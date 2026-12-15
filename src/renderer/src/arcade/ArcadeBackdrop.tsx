import { useEffect, useRef } from 'react'

/** A faint point of light drifting slowly upward. */
interface Mote {
  x: number
  y: number
  speed: number
  size: number
  cyan: boolean
  phase: number
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Synthwave mode's world behind the app, kept quiet: a near-black (or near-white) base, one
 * thin glowing horizon, a faint perspective grid that fades out toward it and drifts slowly,
 * and a few motes of light. The board sits on a mostly opaque fill, so this reads as
 * atmosphere at the edges rather than something to look at.
 */
export function ArcadeBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current!
    const g = canvas.getContext('2d')
    if (!g) return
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
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : h + 4,
      speed: 6 + Math.random() * 14,
      size: 0.6 + Math.random() * 1.1,
      cyan: Math.random() < 0.5,
      phase: Math.random() * Math.PI * 2
    })
    const motes = Array.from({ length: 28 }, () => spawn(true))

    let last = performance.now()
    let frame = 0
    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const dark = document.documentElement.classList.contains('dark')
      const pink = dark ? '255, 79, 216' : '214, 51, 160'
      const cyan = dark ? '77, 225, 255' : '0, 150, 200'

      g.fillStyle = dark ? '#08070d' : '#faf9fc'
      g.fillRect(0, 0, w, h)

      const horizon = h * 0.66

      // A soft bloom above the horizon, brightest in the middle.
      const bloom = g.createRadialGradient(w / 2, horizon, 0, w / 2, horizon, w * 0.55)
      bloom.addColorStop(0, `rgba(${pink}, ${dark ? 0.16 : 0.1})`)
      bloom.addColorStop(1, `rgba(${pink}, 0)`)
      g.fillStyle = bloom
      g.fillRect(0, 0, w, h)

      // Floor grid: rows drift toward the viewer, columns converge on the horizon, and both
      // fade out with distance so the grid dissolves into the horizon.
      g.lineWidth = 1
      const t = (now / 6000) % 1
      for (let i = 0; i < 12; i++) {
        const z = (i + t) / 12
        const y = horizon + (h - horizon) * z * z
        g.strokeStyle = `rgba(${pink}, ${(dark ? 0.16 : 0.12) * z})`
        g.beginPath()
        g.moveTo(0, y)
        g.lineTo(w, y)
        g.stroke()
      }
      const columns = g.createLinearGradient(0, horizon, 0, h)
      columns.addColorStop(0, `rgba(${pink}, 0)`)
      columns.addColorStop(1, `rgba(${pink}, ${dark ? 0.14 : 0.1})`)
      g.strokeStyle = columns
      for (let i = -14; i <= 14; i++) {
        g.beginPath()
        g.moveTo(w / 2 + i * 14, horizon)
        g.lineTo(w / 2 + i * w * 0.16, h)
        g.stroke()
      }

      // The horizon: one hairline, pink at the center fading to cyan, then to nothing.
      const line = g.createLinearGradient(0, 0, w, 0)
      line.addColorStop(0, `rgba(${cyan}, 0)`)
      line.addColorStop(0.3, `rgba(${cyan}, 0.5)`)
      line.addColorStop(0.5, `rgba(${pink}, 0.8)`)
      line.addColorStop(0.7, `rgba(${cyan}, 0.5)`)
      line.addColorStop(1, `rgba(${cyan}, 0)`)
      g.fillStyle = line
      g.fillRect(0, horizon, w, 1)

      // Motes.
      for (let i = 0; i < motes.length; i++) {
        const m = motes[i]
        m.y -= m.speed * dt
        if (m.y < -4) motes[i] = spawn(false)
        g.globalAlpha = (dark ? 0.5 : 0.4) * (0.5 + 0.5 * Math.sin(now / 1200 + m.phase))
        g.fillStyle = `rgb(${m.cyan ? cyan : pink})`
        g.beginPath()
        g.arc(m.x, m.y, m.size, 0, Math.PI * 2)
        g.fill()
      }
      g.globalAlpha = 1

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

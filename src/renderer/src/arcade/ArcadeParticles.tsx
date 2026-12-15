import { useEffect, useRef } from 'react'
import { speechesFor, speechSide, type Flow } from '@/lib/flows'
import type { Pos } from '@/lib/grid'
import { newCells } from './changes'
import { sfx } from './sfx'

interface Props {
  /** The open flow, or null when the file has none. */
  flow: Flow | null
  /** The grid's active cell, for the color of keystroke sparks. */
  getActive: () => Pos | undefined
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

/** The palette a side's particles glow in. */
const SIDE_COLORS = { aff: ['#4de1ff', '#7aa8ff', '#ffffff'], neg: ['#ff5ea8', '#ff9a5e', '#ffffff'] }

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/**
 * Arcade mode's particles inside an open flow: glowing sparks off the cell on every
 * keystroke, and a burst (with a flash) from each cell that gains text, an extension mark
 * or a highlight. It only watches: nothing here changes the flow, takes focus or swallows
 * a key.
 */
export function ArcadeParticles({ flow, getActive }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const particles = useRef<Particle[]>([])
  const seen = useRef<{ id: string | null; rows: Flow['rows'] }>({ id: flow?.id ?? null, rows: flow?.rows ?? [] })
  const flowRef = useRef(flow)
  flowRef.current = flow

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

  // A burst from every cell that just gained something.
  useEffect(() => {
    const prev = seen.current
    seen.current = { id: flow?.id ?? null, rows: flow?.rows ?? [] }
    // Switching flows isn't a change to celebrate.
    if (!flow || prev.id !== flow.id || prev.rows === flow.rows) return
    const speeches = speechesFor(flow.side)
    const changes = newCells(prev.rows, flow.rows, speeches)
    for (const { r, c } of changes) {
      const el = document.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`)
      if (!el) continue
      const box = el.getBoundingClientRect()
      burst(box.left + box.width / 2, box.top + box.height / 2, SIDE_COLORS[speechSide(speeches[c])], 22)
      el.setAttribute('data-arcade-flash', '')
      setTimeout(() => el.removeAttribute('data-arcade-flash'), 260)
    }
    if (changes.length > 0) sfx.cell()
  }, [flow?.id, flow?.rows])

  // Every keystroke in the grid sparks off the cell being typed in.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const editor = e.target instanceof HTMLElement && e.target.closest('[data-grid-editor]')
      if (!editor || e.metaKey || e.ctrlKey || (e.key.length !== 1 && e.key !== 'Backspace')) return
      sfx.key()
      const box = (editor as HTMLElement).getBoundingClientRect()
      const f = flowRef.current
      const at = getActive()
      const side = f && at ? speechSide(speechesFor(f.side)[at.c]) : 'aff'
      burst(box.left + 8 + Math.random() * Math.max(10, box.width - 16), box.bottom - 2, SIDE_COLORS[side], 4, 0.45)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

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
        g.shadowColor = p.color
        g.shadowBlur = 8
        g.fillStyle = p.color
        g.fillRect(p.x, p.y, p.size, p.size)
      }
      g.globalAlpha = 1
      g.shadowBlur = 0
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])

  return <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 z-[45] size-full" />
}

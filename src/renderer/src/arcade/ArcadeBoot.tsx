import { useEffect, useRef, useState } from 'react'
import { drawAbomination } from './draw'
import { makeAbomination } from './sprites'
import { sfx } from './sfx'

const STEPS = [
  'Booting flow engine',
  'Shuffling 1NC shells',
  'Sharpening perms',
  'Calibrating speech timer',
  'Indexing blockfiles',
  'Feeding the abominations',
  'Polishing the ballot'
]

/** How long the bar takes to fill, and how long "press any key" waits before going on by itself. */
const LOAD_MS = 1900
const IDLE_MS = 2600

const SEGMENTS = 24

/**
 * Arcade mode's loading screen: the logo slams in, a segmented bar fills while silly loading
 * steps tick past, a parade of abominations marches along the bottom, and then it waits for
 * any key (or goes on by itself). Escape or a click skips it at any point. Keys pressed here
 * never reach the app underneath.
 */
export function ArcadeBoot({ onDone }: { onDone: () => void }) {
  const [progress, setProgress] = useState(0)
  const [leaving, setLeaving] = useState(false)
  const parade = useRef<HTMLCanvasElement>(null)
  const done = useRef(onDone)
  done.current = onDone
  const loaded = progress >= 1

  const leave = useRef(() => {})
  leave.current = () => {
    if (leaving) return
    setLeaving(true)
    sfx.start()
    setTimeout(() => done.current(), 380)
  }

  useEffect(() => {
    document.documentElement.setAttribute('data-arcade-booting', '')
    sfx.boot()
    const start = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const p = Math.min(1, (now - start) / LOAD_MS)
      // Loading bars never fill evenly.
      setProgress(p < 1 ? Math.min(0.99, p + 0.08 * Math.sin(p * 17)) : 1)
      if (p < 1) frame = requestAnimationFrame(tick)
    })
    return () => {
      cancelAnimationFrame(frame)
      document.documentElement.removeAttribute('data-arcade-booting')
      window.dispatchEvent(new Event('arcade:booted'))
    }
  }, [])

  useEffect(() => {
    if (!loaded) return
    const timer = setTimeout(() => leave.current(), IDLE_MS)
    return () => clearTimeout(timer)
  }, [loaded])

  // Swallow every key while the screen is up; any key continues once loaded, Escape skips.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape' || loaded) leave.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [loaded])

  // The parade: abominations walking left to right along the bottom.
  useEffect(() => {
    const canvas = parade.current!
    const g = canvas.getContext('2d')
    if (!g) return
    const monsters = Array.from({ length: 7 }, (_, i) => makeAbomination(1000 + i * 77 + Math.floor(Math.random() * 1e6)))
    let frame = 0
    const start = performance.now()
    const draw = (now: number) => {
      const w = (canvas.width = canvas.clientWidth)
      const h = (canvas.height = canvas.clientHeight)
      g.clearRect(0, 0, w, h)
      const t = (now - start) / 1000
      monsters.forEach((m, i) => {
        const x = ((t * 90 + i * (w / monsters.length)) % (w + 80)) - 60
        const hop = Math.abs(Math.sin(t * 6 + i)) * 6
        drawAbomination(g, m, Math.floor(t * 6 + i) % 2 ? 1 : 0, x, h - 48 - hop, 4)
      })
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])

  const step = STEPS[Math.min(STEPS.length - 1, Math.floor(progress * STEPS.length))]
  const lit = Math.round(progress * SEGMENTS)

  return (
    <div
      data-arcade-boot
      data-leaving={leaving || undefined}
      role="dialog"
      aria-label="Loading"
      onMouseDown={() => leave.current()}
      className="arcade-boot fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden select-none"
    >
      <div className="arcade-boot-rays" aria-hidden />
      <div className="relative flex flex-col items-center">
        <div className="arcade-boot-kicker">Autopilot Systems presents</div>
        <h1 className="arcade-logo" data-text="DEBATE AUTOPILOT">
          DEBATE AUTOPILOT
        </h1>
        <div className="arcade-boot-edition">ARCADE EDITION</div>

        <div className="mt-14 w-[min(520px,80vw)]">
          <div className="arcade-bar" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
            {Array.from({ length: SEGMENTS }, (_, i) => (
              <span key={i} data-on={i < lit || undefined} style={{ ['--i' as string]: i }} />
            ))}
          </div>
          <div className="mt-2 flex justify-between font-mono text-2xs tracking-widest text-white/70 uppercase">
            <span>{loaded ? 'All systems go' : `${step}…`}</span>
            <span>{Math.round(progress * 100)}%</span>
          </div>
        </div>

        <div className="arcade-press mt-12" data-ready={loaded || undefined}>
          {loaded ? 'PRESS ANY KEY' : 'LOADING'}
        </div>
      </div>
      <canvas ref={parade} aria-hidden className="absolute inset-x-0 bottom-10 h-24 w-full" />
      <div className="absolute bottom-3 font-mono text-2xs tracking-[0.3em] text-white/50">© 2026 AUTOPILOT · CREDIT 01</div>
    </div>
  )
}

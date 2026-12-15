import { useEffect, useRef, useState } from 'react'

/** How long the line takes to draw across, then how long the screen holds before fading. */
const LOAD_MS = 1100
const HOLD_MS = 250
const FADE_MS = 400

/**
 * Synthwave mode's loading screen, shown when the mode is turned on: the name, a hairline
 * that draws across under it, and a fade into the app. Any key or click skips it, and keys
 * pressed here never reach the app underneath.
 */
export function ArcadeBoot({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false)
  const done = useRef(onDone)
  done.current = onDone

  const leave = useRef(() => {})
  leave.current = () => {
    if (leaving) return
    setLeaving(true)
    setTimeout(() => done.current(), FADE_MS)
  }

  useEffect(() => {
    const timer = setTimeout(() => leave.current(), LOAD_MS + HOLD_MS)
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      leave.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])

  return (
    <div
      data-arcade-boot
      data-leaving={leaving || undefined}
      role="dialog"
      aria-label="Loading"
      onMouseDown={() => leave.current()}
      className="arcade-boot fixed inset-0 z-[100] flex items-center justify-center select-none"
      style={{ ['--load' as string]: `${LOAD_MS}ms`, ['--fade' as string]: `${FADE_MS}ms` }}
    >
      <div className="flex w-[240px] flex-col items-center">
        <div className="arcade-boot-name">Debate Autopilot</div>
        <div className="arcade-boot-track" role="progressbar" aria-label="Loading">
          <span />
        </div>
      </div>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { ArcadeBackdrop } from './ArcadeBackdrop'
import { ArcadeBoot } from './ArcadeBoot'
import { setMuted } from './sfx'
import './arcade.css'

/**
 * Arcade mode's app-wide pieces, mounted once by Root: the world behind the app, and the
 * loading screen, shown when the app starts with arcade mode on and again whenever it's
 * turned on. Renders nothing while arcade mode is off.
 */
export function Arcade({ on, sound }: { on: boolean; sound: boolean }) {
  const [booting, setBooting] = useState(on)
  const was = useRef(on)

  useEffect(() => {
    if (on && !was.current) setBooting(true)
    was.current = on
    document.documentElement.toggleAttribute('data-arcade', on)
    // Saved for index.html, which sets the attribute before the app loads so the first frame
    // is already dark and neon instead of flashing the plain theme.
    try {
      localStorage.setItem('debate-autopilot:arcade', on ? '1' : '')
    } catch {
      // Storage unavailable: the first frame just won't be themed.
    }
  }, [on])

  useEffect(() => setMuted(!sound), [sound])

  if (!on) return null
  return (
    <>
      <ArcadeBackdrop />
      {booting && <ArcadeBoot onDone={() => setBooting(false)} />}
    </>
  )
}

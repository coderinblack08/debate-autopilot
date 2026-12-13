import { useEffect } from 'react'

const VISIBLE_MS = 4000

interface Props {
  /** A new object shows again and restarts the timer, even with the same text. */
  notice: { text: string } | null
  onDone: () => void
}

/** A brief status line for things that happen off-screen, like a jump CardMirror couldn't make. */
export function Notice({ notice, onDone }: Props) {
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(onDone, VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [notice])

  if (!notice) return null
  return (
    <div
      role="status"
      className="pointer-events-none fixed bottom-4 left-1/2 z-50 max-w-[80vw] -translate-x-1/2 rounded-md border bg-popover px-3 py-1.5 text-ui text-popover-foreground shadow-lg"
    >
      {notice.text}
    </div>
  )
}

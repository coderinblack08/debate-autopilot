import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { cn } from '../cn'

export interface ToastProps extends Omit<ComponentProps<'div'>, 'children'> {
  /** What to show, or null for nothing. A new object shows again and restarts the timer, even with the same text. */
  message: { text: ReactNode } | null
  /** Called once the toast has been up for `duration`; clear `message` here. */
  onDone: () => void
  /** How long the toast stays up, in milliseconds. */
  duration?: number
}

/**
 * A brief status line at the bottom of the window, for things that happen off-screen or in
 * the background, like a card's extension reaching the clipboard. It never takes focus or
 * clicks, and appears and leaves instantly.
 */
export function Toast({ message, onDone, duration = 4000, className, ...props }: ToastProps) {
  const done = useRef(onDone)
  done.current = onDone
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => done.current(), duration)
    return () => clearTimeout(timer)
  }, [message, duration])

  if (!message) return null
  return (
    <div
      role="status"
      data-slot="toast"
      className={cn(
        'pointer-events-none fixed bottom-4 left-1/2 z-50 max-w-[80vw] -translate-x-1/2 rounded-md border bg-popover px-3 py-1.5 text-ui text-popover-foreground shadow-lg',
        className
      )}
      {...props}
    >
      {message.text}
    </div>
  )
}

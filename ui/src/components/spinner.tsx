import type { ComponentProps } from 'react'
import { LoaderCircle } from 'lucide-react'
import { cn } from '../cn'

/**
 * Something is working in the background, such as Claude writing a card's extension. The
 * one moving thing in an otherwise still UI, so use it only while waiting on the network,
 * never as decoration.
 */
export function Spinner({ className, ...props }: ComponentProps<'svg'>) {
  return (
    <LoaderCircle
      role="status"
      aria-label="Loading"
      data-slot="spinner"
      className={cn('size-3.5 shrink-0 animate-spin text-muted-foreground', className)}
      {...props}
    />
  )
}

/** A spinner with a one-line status beside it, truncated to fit and announced to screen readers. */
export function BusyLabel({ children, className, ...props }: ComponentProps<'div'>) {
  return (
    <div role="status" data-slot="busy-label" className={cn('flex min-w-0 items-center gap-1.5', className)} {...props}>
      <Spinner aria-hidden className="size-3" />
      <span className="truncate">{children}</span>
    </div>
  )
}

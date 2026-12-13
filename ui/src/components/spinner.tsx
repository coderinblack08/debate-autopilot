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

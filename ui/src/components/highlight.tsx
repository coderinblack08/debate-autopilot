import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../cn'

/**
 * Text with some character ranges emphasized, for showing why a search result matched.
 * Ranges are half-open [start, end), sorted and non-overlapping.
 */
export function Highlight({
  text,
  ranges,
  className,
  ...props
}: Omit<ComponentProps<'span'>, 'children'> & { text: string; ranges: readonly (readonly [number, number])[] }) {
  const parts: ReactNode[] = []
  let at = 0
  ranges.forEach(([s, e], i) => {
    if (s > at) parts.push(text.slice(at, s))
    parts.push(
      <mark key={i} className="bg-transparent font-semibold text-foreground">
        {text.slice(Math.max(s, at), e)}
      </mark>
    )
    at = Math.max(at, e)
  })
  if (at < text.length) parts.push(text.slice(at))
  return (
    <span data-slot="highlight" className={cn('truncate', className)} {...props}>
      {parts}
    </span>
  )
}

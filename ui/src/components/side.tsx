import type { ComponentProps } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../cn'

export type Side = 'aff' | 'neg'

/** Text color for a side. Use for anything written by or about that team. */
export const sideText = (side: Side) => (side === 'aff' ? 'text-aff' : 'text-neg')

/** Small filled circle marking which side a flow or item belongs to. */
export function SideDot({ side, className, ...props }: ComponentProps<'span'> & { side: Side }) {
  return (
    <span
      data-slot="side-dot"
      aria-hidden
      className={cn('size-2 shrink-0 rounded-full', side === 'aff' ? 'bg-aff' : 'bg-neg', className)}
      {...props}
    />
  )
}

const badgeVariants = cva(
  'inline-flex h-[18px] shrink-0 items-center gap-1 rounded-sm px-1.5 text-2xs font-semibold whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'bg-secondary text-secondary-foreground',
        outline: 'border text-muted-foreground',
        aff: 'bg-aff-surface font-bold tracking-wide text-aff uppercase',
        neg: 'bg-neg-surface font-bold tracking-wide text-neg uppercase'
      }
    },
    defaultVariants: { variant: 'default' }
  }
)

export function Badge({ className, variant, ...props }: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
}

/**
 * A speech name (1AC, 2NR…) boxed in its team's color, for labelling where a cell or
 * argument sits in the round.
 */
export function SpeechBadge({ side, className, ...props }: ComponentProps<'span'> & { side: Side }) {
  return (
    <span
      data-slot="speech-badge"
      className={cn(
        'inline-flex h-[18px] min-w-9 shrink-0 items-center justify-center rounded-sm border px-1 text-2xs font-semibold tracking-wide tabular-nums',
        side === 'aff' ? 'border-aff/60 text-aff' : 'border-neg/60 text-neg',
        className
      )}
      {...props}
    />
  )
}

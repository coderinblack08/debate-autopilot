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

/** A side's dot followed by a label, such as a speech's name. */
export function SideLabel({ side, children, className, ...props }: ComponentProps<'span'> & { side: Side }) {
  return (
    <span data-slot="side-label" className={cn('flex min-w-0 items-center gap-2', className)} {...props}>
      <SideDot side={side} />
      <span className="truncate">{children}</span>
    </span>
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

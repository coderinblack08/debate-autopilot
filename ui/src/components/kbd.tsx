import type { ComponentProps } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../cn'

const kbdVariants = cva(
  'inline-flex h-[18px] shrink-0 items-center justify-center gap-0.5 font-sans text-2xs tracking-wider text-muted-foreground tabular-nums select-none',
  {
    variants: {
      variant: {
        /** Boxed key cap, for standalone hints ("⌘K to search"). */
        outline: 'min-w-[18px] rounded-sm border bg-muted/50 px-1',
        /** Bare text, for trailing hints inside rows and menu items. */
        ghost: ''
      }
    },
    defaultVariants: { variant: 'outline' }
  }
)

/** A keyboard shortcut hint. Write keys with their macOS glyphs: ⌘ ⌥ ⇧ ⌃ ↵ ⌫. */
export function Kbd({ className, variant, ...props }: ComponentProps<'kbd'> & VariantProps<typeof kbdVariants>) {
  return <kbd data-slot="kbd" className={cn(kbdVariants({ variant }), className)} {...props} />
}

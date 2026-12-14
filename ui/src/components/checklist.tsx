import type { ComponentProps, ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cn } from '../cn'

/** A list of things to do, each ticked off as it's done. */
export function Checklist({ className, ...props }: ComponentProps<'ul'>) {
  return <ul data-slot="checklist" className={cn('flex flex-col', className)} {...props} />
}

interface ChecklistItemProps extends ComponentProps<'li'> {
  /** Ticked and muted. Leave it out for a plain line with no marker, like a note under the list. */
  done?: boolean
  /** Sits at the right edge, level with the first line: usually the Kbd that does the thing. */
  hint?: ReactNode
}

/** One line of a checklist. The text wraps; the marker and hint stay on its first line. */
export function ChecklistItem({ done, hint, className, children, ...props }: ChecklistItemProps) {
  return (
    <li
      data-slot="checklist-item"
      data-done={done || undefined}
      className={cn('flex items-start gap-2 py-1.5 leading-[18px]', (done || done === undefined) && 'text-muted-foreground', className)}
      {...props}
    >
      {done !== undefined && (
        <span
          aria-hidden
          className={cn(
            'mt-0.5 grid size-3.5 shrink-0 place-items-center rounded-full border border-muted-foreground/60',
            done && 'border-transparent bg-muted-foreground text-background'
          )}
        >
          {done && <Check className="size-2.5" strokeWidth={3.5} />}
        </span>
      )}
      <span className="min-w-0 flex-1">
        {done !== undefined && <span className="sr-only">{done ? 'Done: ' : 'To do: '}</span>}
        {children}
      </span>
      {hint && <span className="flex shrink-0 items-center gap-1">{hint}</span>}
    </li>
  )
}

import { useId, type ComponentProps, type ReactNode } from 'react'
import { cn } from '../cn'

/**
 * A small label above a control or a group of controls, for the fields of a dialog. The
 * label names the group for screen readers, so it works for buttons and menus as well as inputs.
 */
export function Field({ label, children, className, ...props }: ComponentProps<'div'> & { label: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} data-slot="field" className={cn('flex flex-col gap-1.5', className)} {...props}>
      <span id={id} className="text-2xs font-medium text-muted-foreground">
        {label}
      </span>
      {children}
    </div>
  )
}

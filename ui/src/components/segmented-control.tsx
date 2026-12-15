import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../cn'
import { Button } from './button'

export interface SegmentedControlProps<T extends string> extends Omit<ComponentProps<'div'>, 'onChange'> {
  options: readonly { value: T; label: ReactNode; disabled?: boolean }[]
  value: T
  onChange: (value: T) => void
  size?: 'sm' | 'default'
}

/** A row of equal-width buttons, one of them pressed: a choice between a few options. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'sm',
  className,
  ...props
}: SegmentedControlProps<T>) {
  return (
    <div role="group" data-slot="segmented-control" className={cn('flex gap-1.5', className)} {...props}>
      {options.map((option) => (
        <Button
          key={option.value}
          type="button"
          variant={option.value === value ? 'secondary' : 'outline'}
          size={size}
          aria-pressed={option.value === value}
          disabled={option.disabled}
          className="min-w-0 flex-1"
          onClick={() => onChange(option.value)}
        >
          <span className="truncate">{option.label}</span>
        </Button>
      ))}
    </div>
  )
}

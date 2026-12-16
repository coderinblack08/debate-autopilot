import type { ComponentProps, KeyboardEvent } from 'react'
import { Minus, Plus } from 'lucide-react'
import { cn } from '../cn'
import { Button } from './button'
import { MAX_ZOOM, MIN_ZOOM, sliderToZoom, stepZoom, zoomToSlider } from './zoom'

/** Bottom bar of a pane, for view state like zoom and flow actions. */
export function Statusbar({ className, ...props }: ComponentProps<'footer'>) {
  return (
    <footer
      data-slot="statusbar"
      className={cn(
        'flex min-h-10 shrink-0 items-center justify-end gap-2 border-t bg-sidebar p-1 text-ui text-muted-foreground select-none',
        className
      )}
      {...props}
    />
  )
}

interface StatusbarButtonProps extends ComponentProps<typeof Button> {
  /** Fill it blue, for something the app is offering, like an update that's ready. */
  notice?: boolean
}

/** A quiet text button for a statusbar action, like attaching a file. Works as a menu trigger too. */
export function StatusbarButton({ notice = false, className, ...props }: StatusbarButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      data-slot="statusbar-button"
      className={cn(
        'font-normal',
        notice
          ? 'bg-notice-surface text-notice hover:bg-notice-surface-strong dark:hover:bg-notice-surface-strong'
          : 'text-muted-foreground hover:text-foreground',
        className
      )}
      {...props}
    />
  )
}

const stepButton =
  'flex size-8 cursor-pointer items-center justify-center rounded-md hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40'

// The range input is restyled from scratch: a 1px track and a small square-ish thumb,
// matching the grid's flat look. No transitions.
const slider = cn(
  'h-5 w-28 cursor-pointer appearance-none bg-transparent outline-none',
  '[&::-webkit-slider-runnable-track]:h-px [&::-webkit-slider-runnable-track]:bg-muted-foreground/50',
  '[&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:h-[11px] [&::-webkit-slider-thumb]:w-[5px] [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-[1px] [&::-webkit-slider-thumb]:bg-foreground',
  '[&::-moz-range-track]:h-px [&::-moz-range-track]:bg-muted-foreground/50',
  '[&::-moz-range-thumb]:h-[11px] [&::-moz-range-thumb]:w-[5px] [&::-moz-range-thumb]:rounded-[1px] [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-foreground',
  'focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-ring/50'
)

interface ZoomControlProps extends Omit<ComponentProps<'div'>, 'onChange'> {
  /** Current zoom as a scale factor (1 = 100%). */
  value: number
  onChange: (zoom: number) => void
}

/**
 * Excel-style zoom: − and + step through the zoom stops, the slider is continuous (with
 * 100% in the middle), and clicking the percentage resets to 100%.
 */
export function ZoomControl({ value, onChange, className, ...props }: ZoomControlProps) {
  // Arrow keys step through the stops; the native step would be too fine to see.
  const onSliderKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    onChange(stepZoom(value, dir))
  }

  return (
    <div data-slot="zoom-control" className={cn('flex items-center gap-1', className)} {...props}>
      <button
        type="button"
        aria-label="Zoom out"
        className={stepButton}
        disabled={value <= MIN_ZOOM}
        onClick={() => onChange(stepZoom(value, -1))}
      >
        <Minus className="size-3.5" />
      </button>
      <input
        type="range"
        aria-label="Zoom"
        min={-100}
        max={100}
        value={zoomToSlider(value)}
        onChange={(e) => onChange(sliderToZoom(Number(e.target.value)))}
        onKeyDown={onSliderKey}
        className={slider}
      />
      <button
        type="button"
        aria-label="Zoom in"
        className={stepButton}
        disabled={value >= MAX_ZOOM}
        onClick={() => onChange(stepZoom(value, 1))}
      >
        <Plus className="size-3.5" />
      </button>
      <button
        type="button"
        title="Reset to 100%"
        className="h-8 w-11 cursor-pointer rounded-md pr-2 text-right text-xs tabular-nums hover:bg-accent hover:text-foreground"
        onClick={() => onChange(1)}
      >
        {Math.round(value * 100)}%
      </button>
    </div>
  )
}

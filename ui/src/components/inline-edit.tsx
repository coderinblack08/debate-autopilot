import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { cn } from '../cn'
import type { Side } from './side'

// A wash of the side's color, so the selection reads on the canvas, the sidebar and a filled row alike.
const selection: Record<Side, string> = { aff: 'selection:bg-aff/30', neg: 'selection:bg-neg/30' }

type InlineEditProps = Omit<ComponentProps<'input'>, 'value' | 'defaultValue' | 'onChange'> & {
  /** The text being edited. */
  value: string
  /** Called with the trimmed text, only when it changed and isn't blank. */
  onCommit: (value: string) => void
  /** Called once when editing ends, whether or not anything was committed. */
  onClose: () => void
  /** Tints the selection with a side's color. */
  tone?: Side
}

/**
 * Text edited in place of a label, like renaming a spreadsheet tab: no box or ring, just the
 * same text with everything selected, sized to what's typed. Enter or leaving the field
 * commits, Escape cancels, and a blank name keeps the old one.
 */
export function InlineEdit({ value, onCommit, onClose, tone, className, ...props }: InlineEditProps) {
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)

  useLayoutEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  // Enter and Escape close the field, which then loses focus: only the first of those counts.
  const finish = (commit: boolean) => {
    if (done.current) return
    done.current = true
    const next = input.current?.value.trim()
    if (commit && next && next !== value) onCommit(next)
    onClose()
  }

  return (
    <input
      ref={input}
      data-slot="inline-edit"
      defaultValue={value}
      spellCheck={false}
      autoComplete="off"
      className={cn(
        'min-w-[1ch] cursor-text bg-transparent outline-none [field-sizing:content] selection:text-foreground',
        tone ? selection[tone] : 'selection:bg-foreground/20',
        className
      )}
      {...props}
      onBlur={() => finish(true)}
      // Keys and clicks stay in the field, so the row or tab around it doesn't act on them.
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        // Closing usually hands focus to something else (the grid's cell editor) before this
        // key's default action runs, so cancel it or the Enter lands there as a line break.
        if (e.key === 'Enter') {
          e.preventDefault()
          finish(true)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          finish(false)
        }
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  )
}

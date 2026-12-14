import { cva } from 'class-variance-authority'
import { cn } from '../cn'

/*
 * Visual vocabulary for the flow grid. The grid's behavior lives in the app; these are
 * the classes it renders with, so the docs and any other grid-like view look identical.
 */

/**
 * Text metrics shared by cells and the cell editor, so text wraps at the same points in both.
 * The sizes are --grid-* variables in theme.css, sized so one line fills --grid-row exactly.
 */
export const gridCellText =
  'px-(--grid-cell-px) pt-(--grid-cell-pt) pb-(--grid-cell-pb) text-cell whitespace-pre-wrap break-words'

export const gridCell = cn(gridCellText, 'min-h-(--grid-row) min-w-0 border-r border-b')

/**
 * Marks a cell linked to an outside source (a CardMirror card), which the app keeps
 * read-only: a small flag in the top left corner, where the eye starts reading the cell,
 * so a card stands apart from the analytics typed around it.
 */
export const gridCellLinked =
  'relative after:absolute after:top-0 after:left-0 after:border-[4px] after:border-transparent after:border-t-muted-foreground after:border-l-muted-foreground'

/**
 * Marks a cell created by expanding a block (Cmd+O): a recessed fill, so the block's cards
 * and analytics read as one shaded band under its heading. Use it in place of
 * `gridCellLinked`: sitting under a block's heading already says where the cell came from.
 */
export const gridCellBlockChild = 'bg-muted/60'

/** Compact chevron button in the top-right corner of an expandable block header cell. */
export const gridCellBlockToggle =
  'absolute top-2 right-1.5 flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-2.5'

/** A card's cite line ("Okafor 25"): quieter than the tag above it, the way a card reads. */
export const gridCellCite = 'text-muted-foreground'

/** A cell the user highlighted (Cmd+H): a highlighter-yellow fill under the text. */
export const gridCellHighlight = 'bg-highlight'

/**
 * Marks the source card cell while Claude is extending it in the background: a subtle neutral
 * fill that never overlaps the card's text or shifts row height, and yields to `gridCellHighlight`.
 */
export const gridCellExtending = 'bg-muted/70'

/**
 * `gridCellExtending` for a cell inside an expanded block: one step past the block's own
 * fill, so the card being extended still stands out from the cards around it.
 */
export const gridCellBlockChildExtending = 'bg-accent'

/**
 * Put on a cell's text when it extends an argument from the same team's earlier speech:
 * (Cmd+E): an arrow in the text's own color leads it, the way debaters mark an extension
 * on paper.
 * It's decoration, not text, so it never ends up in the editor or on the clipboard.
 */
export const gridCellExtended = "before:content-['→_']"

export const gridCorner = 'sticky top-0 left-0 z-40 h-(--grid-header) border-r border-b bg-sidebar'

export const gridColumnHeader = cva(
  'sticky top-0 z-30 h-(--grid-header) border-r border-b text-center text-xs leading-(--grid-header) font-bold tracking-wide',
  {
    variants: {
      side: { aff: 'bg-aff-surface text-aff', neg: 'bg-neg-surface text-neg' },
      selected: { true: '', false: '' }
    },
    compoundVariants: [
      { side: 'aff', selected: true, className: 'bg-aff-surface-strong' },
      { side: 'neg', selected: true, className: 'bg-neg-surface-strong' }
    ],
    defaultVariants: { selected: false }
  }
)

// Same top padding and line height as a cell, so the number lines up with the first line of text.
export const gridRowHeader = cva(
  'sticky left-0 z-30 border-r border-b pt-(--grid-cell-pt) text-center text-2xs leading-(--grid-line) tabular-nums',
  {
    variants: {
      selected: {
        true: 'bg-accent font-semibold text-foreground',
        false: 'bg-sidebar text-muted-foreground'
      }
    },
    defaultVariants: { selected: false }
  }
)

/** Absolutely positioned boxes drawn over the cells. */
export const gridOverlay = cva('pointer-events-none absolute z-10', {
  variants: {
    kind: {
      selection: 'border border-foreground/50 bg-foreground/[0.07]',
      clipboard: 'border-2 border-dashed border-foreground/60',
      active: 'border-[1.5px] border-foreground'
    }
  }
})

/** The in-place cell editor: invisible while selecting, a raised box while editing. */
export const gridEditor = cva(cn(gridCellText, 'absolute z-20 resize-none overflow-hidden outline-none [field-sizing:content]'), {
  variants: {
    editing: {
      true: 'bg-background shadow-lg ring-[1.5px] ring-foreground select-text ring-inset',
      false: 'pointer-events-none caret-transparent opacity-0'
    }
  }
})

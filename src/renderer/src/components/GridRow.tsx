import { Fragment, memo } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { isBlockHeaderExpandable } from '@/lib/expandBlock'
import { speechSide, type Row, type Side, type Speech } from '@/lib/flows'
import {
  cn,
  gridCell,
  gridCellBlockChild,
  gridCellBlockToggle,
  gridCellCite,
  gridCellExtended,
  gridCellExtending,
  gridCellHighlight,
  gridCellLinked,
  gridRowHeader,
  sideText
} from '@autopilot/ui'

interface Props {
  r: number
  /** The row's content, or undefined for a blank row past the end of the flow. */
  row: Row | undefined
  speeches: Speech[]
  showRowNumbers: boolean
  /** Whether the selection covers this row, which bolds its number. */
  selected: boolean
  /** The column being edited in this row, or -1. */
  liveC: number
  /** The editor's draft, mirrored into the live cell so the row grows as you type. Only read when liveC >= 0. */
  draft: string
  pendingCards: ReadonlySet<string> | undefined
  hasAttachment: boolean
  /** Shown in the chevron's tooltip, e.g. " (⌘O)". */
  blockToggleHint: string
  /** The chevron on an expandable block was pressed. Must be stable across renders. */
  onBlockToggle: (r: number, c: number) => void
}

/**
 * A textarea shows a trailing newline as an empty last line, but a pre-wrap div doesn't.
 * Pad it so a cell mirroring the editor's draft is exactly as tall as the editor.
 */
const withTrailingLine = (text: string) => (text.endsWith('\n') ? text + '​' : text)

/** A card's text with its cite lines muted. */
function renderCites(text: string, cites: number[]) {
  return text.split('\n').map((line, i) => (
    <Fragment key={i}>
      {i > 0 && '\n'}
      {cites.includes(i) ? <span className={gridCellCite}>{line}</span> : line}
    </Fragment>
  ))
}

// A cell's classes depend on a handful of flags, so merge each combination once instead of
// running tailwind-merge for every cell on every render.
const cellClasses = new Map<string, string>()
function cellClass(
  side: Side,
  link: 'none' | 'linked' | 'child',
  expandable: boolean,
  extending: boolean,
  highlighted: boolean,
  showRowNumbers: boolean
): string {
  const key = `${side}${link}${+expandable}${+extending}${+highlighted}${+showRowNumbers}`
  let cls = cellClasses.get(key)
  if (cls === undefined) {
    cls = cn(
      gridCell,
      'scroll-mt-(--grid-header)',
      showRowNumbers && 'scroll-ml-10',
      // A cell under an expanded block's heading takes the block's band instead of the
      // linked flag: its place already says where it came from.
      link === 'child' && gridCellBlockChild({ side }),
      link === 'linked' && gridCellLinked,
      // `relative` anchors the chevron; a heading nested in a block has no flag to do it.
      expandable && 'relative pr-6',
      extending && gridCellExtending,
      highlighted && gridCellHighlight
    )
    cellClasses.set(key, cls)
  }
  return cls
}

const textClasses = new Map<string, string>()
function textClass(side: Side, heading: boolean, extended: boolean): string {
  const key = `${side}${+heading}${+extended}`
  let cls = textClasses.get(key)
  if (cls === undefined) {
    cls = cn(sideText(side), heading && 'font-semibold', extended && gridCellExtended)
    textClasses.set(key, cls)
  }
  return cls
}

const rowHeaderClass = { true: gridRowHeader({ selected: true }), false: gridRowHeader({ selected: false }) }

/**
 * One row of the flow grid: its number and its cells, as direct children of the CSS grid.
 * Memoized, so moving the cursor or typing re-renders only the rows whose props changed:
 * an edit replaces only the rows it touches, and the rest keep their identity.
 */
export const GridRow = memo(function GridRow({
  r,
  row,
  speeches,
  showRowNumbers,
  selected,
  liveC,
  draft,
  pendingCards,
  hasAttachment,
  blockToggleHint,
  onBlockToggle
}: Props) {
  return (
    <>
      {showRowNumbers && (
        <div data-hr={r} className={rowHeaderClass[`${selected}`]}>
          {r + 1}
        </div>
      )}
      {speeches.map((speech, c) => {
        // Text wraps inside the cell; the grid row grows to fit its tallest cell.
        // The cell being edited shows the draft, so its row grows as you type
        // (the opaque editor sits on top of it, so the text never shows twice).
        const live = c === liveC
        const side = speechSide(speech)
        const source = row?.src?.[speech]
        const extending = Boolean(source && pendingCards?.has(source.token))
        const expandable = !live && isBlockHeaderExpandable(source, hasAttachment)
        const expanded = Boolean(source?.expandedBlockId)
        const link = !source ? 'none' : source.parentBlockId ? 'child' : 'linked'
        return (
          <div
            key={speech}
            data-r={r}
            data-c={c}
            className={cellClass(side, link, expandable, extending, Boolean(row?.hl?.[speech]), showRowNumbers)}
          >
            <span
              // The editor holds only the text, so drop the arrow while editing to keep wrapping identical.
              className={textClass(side, Boolean(source?.heading), !live && Boolean(row?.ext?.[speech]))}
            >
              {live ? withTrailingLine(draft) : source?.cites ? renderCites(row?.[speech] ?? '', source.cites) : row?.[speech]}
            </span>
            {expandable && (
              <button
                type="button"
                tabIndex={-1}
                data-block-toggle
                aria-label={expanded ? 'Collapse block' : 'Expand block'}
                title={`${expanded ? 'Collapse block' : 'Expand block'}${blockToggleHint}`}
                className={gridCellBlockToggle}
                onMouseDown={(e) => {
                  if (e.button !== 0) return
                  e.preventDefault()
                  e.stopPropagation()
                  onBlockToggle(r, c)
                }}
              >
                {expanded ? <ChevronDown /> : <ChevronRight />}
              </button>
            )}
          </div>
        )
      })}
    </>
  )
})

import { Fragment } from 'react'
import { ChevronDown } from 'lucide-react'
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
  gridColumnHeader,
  gridCorner,
  gridOverlay,
  gridRowHeader,
  sideText
} from '@autopilot/ui'
import { Code, Page, Props, Section } from '../kit'

const SPEECHES = ['1AC', '1NC', '2AC', '2NC', '1NR'] as const
const side = (s: string) => (s[1] === 'A' ? 'aff' : 'neg')
/** Cells shown highlighted (Cmd+H), as [row, column]. */
const HIGHLIGHTED = new Set(['0,1', '3,2'])
/** Cells that extend an argument from the team's earlier speech (Cmd+E), as [row, column]. */
const EXTENDED = new Set(['0,3'])
const ROWS: Partial<Record<(typeof SPEECHES)[number], string>>[] = [
  { '1AC': 'Heg decline inevitable — Brands 24', '1NC': 'Heg unsustainable — Posen', '2AC': 'Posen is old; our ev postdates AUKUS', '2NC': 'Heg unsustainable — Posen' },
  { '1AC': 'China closing the gap', '1NC': 'Alt cause: budget', '2AC': 'Plan is cost-neutral', '2NC': 'AT: Cost-Neutral' },
  { '1NC': 'Alt cause: polarization', '2AC': 'N/U — bipartisan on China', '2NC': '1. Budget alone sinks solvency' },
  { '1AC': 'Impact: great power war — Kagan', '1NC': 'No war — nukes deter', '2AC': 'Deterrence fails in multipolarity', '1NR': 'Turn: heg → entanglement' },
  {},
  {}
]
/** Cells sent from CardMirror in the specimen: [row, speech, tag, cite]. */
const CARDS: [number, string, string, string][] = [[4, '1NC', 'Deterrence holds even as power shifts', 'Talmadge 25']]
/** Expanded block header and child in the specimen: [row, col]. */
const BLOCK_HEADER = '1,3'
const BLOCK_CHILDREN = new Set(['2,3'])

/** A static specimen of the flow grid, built from the same class helpers the app uses. */
function Specimen() {
  const selectedCol = 2
  return (
    <div className="overflow-hidden rounded-lg border">
      <div
        className="relative grid bg-background"
        style={{ gridTemplateColumns: `40px repeat(${SPEECHES.length}, minmax(0, 1fr))` }}
      >
        <div className={cn(gridCorner, 'static')} />
        {SPEECHES.map((s, c) => (
          <div key={s} className={cn(gridColumnHeader({ side: side(s), selected: c === selectedCol }), 'static')}>
            {s}
          </div>
        ))}
        {ROWS.map((row, r) => (
          <Fragment key={r}>
            <div className={cn(gridRowHeader({ selected: r === 1 }), 'static')}>{r + 1}</div>
            {SPEECHES.map((s, c) => {
              const isCard = CARDS.some(([cr, cs]) => cr === r && cs === s)
              const key = `${r},${c}`
              const isBlockHeader = key === BLOCK_HEADER
              const isBlockChild = BLOCK_CHILDREN.has(key)
              return (
                <div
                  key={s}
                  className={cn(
                    gridCell,
                    'relative',
                    (isCard || isBlockHeader) && gridCellLinked,
                    isBlockHeader && 'pr-6',
                    isBlockChild && gridCellBlockChild,
                    isCard && gridCellExtending,
                    HIGHLIGHTED.has(key) && gridCellHighlight
                  )}
                >
                  <span
                    className={cn(
                      sideText(side(s)),
                      isBlockHeader && 'font-semibold',
                      EXTENDED.has(key) && gridCellExtended
                    )}
                  >
                    {row[s]}
                    {CARDS.filter(([cr, cs]) => cr === r && cs === s).map(([, , tag, cite]) => (
                      <Fragment key={tag}>
                        {tag}
                        {'\n'}
                        <span className={gridCellCite}>{cite}</span>
                      </Fragment>
                    ))}
                  </span>
                  {isBlockHeader && (
                    <span aria-hidden className={gridCellBlockToggle}>
                      <ChevronDown />
                    </span>
                  )}
                  {r === 1 && c === selectedCol && (
                    <div className={cn(gridOverlay({ kind: 'active' }), '-inset-px')} />
                  )}
                </div>
              )
            })}
          </Fragment>
        ))}
      </div>
    </div>
  )
}

export function GridPage() {
  return (
    <Page
      title="Flow grid"
      lead="The spreadsheet where flowing happens. Its behavior lives in the app's FlowView; its look is a set of class helpers exported from the package, so every grid-shaped view matches."
    >
      <Section
        title="Specimen"
        note="Speech columns are tinted by who gives the speech, cell text takes the same side color, and the active cell gets the brightest line on screen. Row 2 and the 2AC column are shown selected, two cells are highlighted with ⌘H, and the 2NC in row 1 is marked as an extension with a leading arrow. The card in row 5 came from CardMirror (top-left flag and muted cite) and shows the subtle tint applied while ⌘E generates its extension. The 2NC block in row 2 is expanded with ⌘O, and the cell under it carries the recessed fill that marks it as part of the block."
      >
        <Specimen />
      </Section>
      <Section title="Selection overlays" note="Drawn as absolutely positioned boxes over the cells, measured from the real cell elements.">
        <div className="flex gap-4 rounded-lg border bg-background p-5">
          {(['active', 'selection', 'clipboard'] as const).map((kind) => (
            <div key={kind} className="flex flex-col items-center gap-2">
              <div className="relative h-12 w-28 border">
                <div className={cn(gridOverlay({ kind }), 'inset-0')} />
              </div>
              <span className="font-mono text-2xs text-muted-foreground">{kind}</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Helpers">
        <Props
          rows={[
            ['gridCellText', 'string', '', 'Text metrics shared by cells and the editor so wrapping matches exactly'],
            ['gridCell', 'string', '', 'A body cell: text metrics, min row height, right/bottom lines'],
            ['gridCellLinked', 'string', '', 'Add to a cell sent from CardMirror (read-only): a flag in its top left corner'],
            ['gridCellBlockChild', 'string', '', 'Recessed fill on the cells of an expanded block (⌘O), under its heading; use it in place of gridCellLinked'],
            ['gridCellBlockToggle', 'string', '', 'Top-right chevron button on an expandable block header cell'],
            ['gridCellCite', 'string', '', "A card's cite line, muted under the tag"],
            ['gridCellExtended', 'string', '', "Add to a cell's text span when it extends an argument from the team's earlier speech: a leading arrow in the text's color"],
            ['gridCellExtending', 'string', '', 'Subtle neutral fill on a source card while Claude is extending it in the background'],
            ['gridCellBlockChildExtending', 'string', '', 'gridCellExtending for a cell inside an expanded block: one step past the block fill'],
            ['gridCellHighlight', 'string', '', 'Highlighter-yellow fill for a cell marked with ⌘H (the --highlight token)'],
            ['gridCorner', 'string', '', 'Sticky top-left corner'],
            ['gridColumnHeader', 'cva', '{ side, selected }', 'Sticky speech header, tinted by side'],
            ['gridRowHeader', 'cva', '{ selected }', 'Sticky row number'],
            ['gridOverlay', 'cva', "{ kind: 'active' | 'selection' | 'clipboard' }", 'Boxes drawn over cells'],
            ['gridEditor', 'cva', '{ editing }', 'The in-place textarea; invisible until editing']
          ]}
        />
        <Code>{`
<div data-r={r} data-c={c} className={gridCell}>
  <span className={sideText(speechSide(speech))}>{text}</span>
</div>`}</Code>
      </Section>
    </Page>
  )
}

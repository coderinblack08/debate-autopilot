/**
 * Pure helpers for attaching blockfiles, matching 2AC cells to Level 3 blocks for the 2NC/1NR,
 * and collecting 2NC/1NR cells in order for `.docx` export.
 */
import type { ArgumentCell, BlockMatch } from '../../../shared/ai'
import type { BlockInfo, BlockSpeech, ExportItem, ExportSection, ExportSpeechRequest } from '../../../shared/blockfile'
import { speechesFor, type CellSource, type Flow, type FlowAttachment, type Row, type Speech } from './flows'
import { applyChanges, getCell, getSource, type CellChange } from './grid'

/**
 * Collect every non-empty 2AC cell on a flow, noting which rows already have an answer in
 * `targetSpeech` (2NC or 1NR) so Claude has full flow context without overwriting existing answers.
 */
export function collect2ACArguments(rows: Row[], targetSpeech: BlockSpeech): ArgumentCell[] {
  const args: ArgumentCell[] = []
  rows.forEach((row, r) => {
    const text = row['2AC']?.trim()
    if (!text) return
    const answered = !!row[targetSpeech]?.trim()
    args.push({ row: r, text, ...(answered ? { answered: true } : {}) })
  })
  return args
}

/** Build the CellSource for a matched Level 3 block, matching Cmd+Alt+F's linked heading shape. */
export function blockCellSource(attachment: FlowAttachment, block: BlockInfo): CellSource {
  return {
    token: block.token ?? `docx:${attachment.path}#${block.index}`,
    title: attachment.name,
    heading: true,
    block: {
      path: attachment.path,
      index: block.index,
      heading: block.heading
    }
  }
}

/**
 * Insert matched Level 3 block headers into the target speech column (2NC or 1NR) on the
 * corresponding 2AC rows, using the same linked-heading `CellSource` mechanism as Cmd+Alt+F.
 * Never overwrites cells that already have text in the target speech.
 */
export function applyBlockMatches(
  rows: Row[],
  speeches: Speech[],
  targetSpeech: BlockSpeech,
  attachment: FlowAttachment,
  blocks: BlockInfo[],
  matches: BlockMatch[]
): { rows: Row[]; inserted: number } {
  const c = speeches.indexOf(targetSpeech)
  if (c < 0) return { rows, inserted: 0 }

  const byIndex = new Map(blocks.map((b) => [b.index, b]))
  const changes: CellChange[] = []

  for (const match of matches) {
    const block = byIndex.get(match.blockIndex)
    if (!block) continue
    // Never overwrite text the debater already typed or sent while Claude was running.
    if (getCell(rows, speeches, match.row, c).trim()) continue
    changes.push({
      r: match.row,
      c,
      value: block.heading,
      src: blockCellSource(attachment, block)
    })
  }

  if (changes.length === 0) return { rows, inserted: 0 }
  return { rows: applyChanges(rows, speeches, changes), inserted: changes.length }
}

/** Collect every non-empty cell in `speech` for one flow, in exact row order. */
export function buildExportSection(flow: Flow, speech: Speech): ExportSection {
  const speeches = speechesFor(flow.side)
  const c = speeches.indexOf(speech)
  const items: ExportItem[] = []

  if (c >= 0) {
    // When a `.docx`-backed block is expanded in this column, its header already splices the
    // full Level 3 block losslessly, so skip its expanded child rows to avoid duplicating them.
    const expandedDocxGroups = new Set<string>()
    for (const row of flow.rows) {
      const src = row.src?.[speech]
      if (src?.block && src.expandedBlockId) expandedDocxGroups.add(src.expandedBlockId)
    }

    flow.rows.forEach((row, r) => {
      const text = getCell(flow.rows, speeches, r, c).trim()
      if (!text) return
      const src = getSource(flow.rows, speeches, r, c)
      if (src?.parentBlockId && expandedDocxGroups.has(src.parentBlockId)) return
      if (src?.block) {
        items.push({
          kind: 'block',
          docPath: src.block.path,
          blockIndex: src.block.index,
          heading: src.block.heading
        })
      } else if (src) {
        items.push({
          kind: 'cardmirror',
          text,
          ...(src.heading ? { heading: true } : {}),
          ...(src.cites ? { cites: src.cites } : {}),
          ...(src.title ? { title: src.title } : {}),
          ...(src.card ? { card: src.card } : {}),
          ...(flow.attachment ? { attachedPath: flow.attachment.path } : {})
        })
      } else {
        items.push({
          kind: 'text',
          text,
          ...(row.ext?.[speech] ? { extended: true } : {})
        })
      }
    })
  }

  return {
    flowName: flow.name,
    side: flow.side,
    ...(flow.attachment ? { attachedPath: flow.attachment.path } : {}),
    items
  }
}

/** How many flows currently contain at least one non-empty cell in `speech`. */
export function countFlowsWithSpeech(flows: Flow[], speech: Speech): number {
  return flows.filter((f) => f.rows.some((r) => !!r[speech]?.trim())).length
}

/** Build a speech export request for either the active flow or all flows with content in `speech`. */
export function buildExportRequest(
  flows: Flow[],
  activeId: string | null,
  speech: Speech,
  scope: 'active' | 'all',
  roundName: string
): ExportSpeechRequest | null {
  if (scope === 'active') {
    const active = flows.find((f) => f.id === activeId)
    if (!active) return null
    const section = buildExportSection(active, speech)
    if (section.items.length === 0) return null
    return {
      speech,
      suggestedName: `${active.name} - ${speech}`,
      sections: [section]
    }
  }

  const sections = flows.map((f) => buildExportSection(f, speech)).filter((s) => s.items.length > 0)
  if (sections.length === 0) return null
  return {
    speech,
    suggestedName: `${roundName} - ${speech}`,
    sections
  }
}

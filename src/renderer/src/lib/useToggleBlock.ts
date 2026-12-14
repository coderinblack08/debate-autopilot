import { useRef } from 'react'
import { collapseBlockRows, expandBlockRows, findExpandedBlock } from './expandBlock'
import { speechesFor, type BlockItem, type Flow, type Row } from './flows'
import { getCell, getSource, type Pos } from './grid'

interface Options {
  getFlows: () => Flow[]
  getActiveId: () => string | null
  updateFlowRows: (flowId: string, fn: (rows: Row[]) => Row[]) => void
  onSelectCell: (flowId: string, pos: Pos) => void
  onNotice: (text: string) => void
}

/**
 * Cmd+O on a block cell (or any cell inside an expanded block): expand the block into
 * newly inserted rows below its header, or collapse it back when already expanded.
 * Supports both CardMirror-sent blocks (`source.blockItems`) and attached `.docx` blocks.
 */
export function useToggleBlock({ getFlows, getActiveId, updateFlowRows, onSelectCell, onNotice }: Options) {
  const inflight = useRef(new Set<string>())

  const toggleBlock = async (at: Pos): Promise<void> => {
    const flowId = getActiveId()
    const flow = getFlows().find((f) => f.id === flowId)
    if (!flow) return
    const speeches = speechesFor(flow.side)
    const speech = speeches[at.c]
    if (!speech) return

    const source = getSource(flow.rows, speeches, at.r, at.c)
    if (!source) return

    // 1. If focused on any cell in an expanded block that still has child rows, collapse it.
    const expanded = findExpandedBlock(flow.rows, speeches, at)
    if (expanded && expanded.headerRow >= 0 && expanded.childRows.length > 0) {
      let targetRow = expanded.headerRow
      updateFlowRows(flow.id, (rows) => {
        const res = collapseBlockRows(rows, speeches, at)
        if (!res) return rows
        targetRow = res.headerRow
        return res.rows
      })
      onSelectCell(flow.id, { r: targetRow, c: at.c })
      return
    }

    // Don't try to expand a child cell whose header was deleted.
    if (source.parentBlockId) return

    const cellText = getCell(flow.rows, speeches, at.r, at.c).trim()
    const groupId = crypto.randomUUID()

    // 2. Inline block items sent from CardMirror expand synchronously.
    if (source.blockItems && source.blockItems.length > 0) {
      updateFlowRows(flow.id, (rows) => {
        const current = getSource(rows, speeches, at.r, at.c)
        if (!current || current.token !== source.token) return rows
        return (
          expandBlockRows(rows, speeches, at, source.blockItems!, {
            groupId,
            title: current.title
          }) ?? rows
        )
      })
      return
    }

    // 3. Attached .docx block (either matched via `source.block` or heading matching flow.attachment).
    const docPath = source.block?.path ?? (source.heading ? flow.attachment?.path : undefined)
    if (docPath) {
      if (!window.api?.blockfile?.readBlock) {
        onNotice('Restart Debate Autopilot to finish loading block expansion.')
        return
      }
      const key = `${flow.id}\n${at.r}\n${at.c}`
      if (inflight.current.has(key)) return
      inflight.current.add(key)
      try {
        const blockIndex = source.block?.index ?? -1
        const heading = source.block?.heading ?? cellText
        const res = await window.api.blockfile.readBlock(docPath, blockIndex, heading)
        if (!res.ok) {
          onNotice(res.error)
          return
        }
        if (res.value.items.length === 0) {
          onNotice(`“${res.value.heading}” has no items inside it.`)
          return
        }
        const items: BlockItem[] = res.value.items.map((item) => ({
          text: item.text,
          ...(item.token ? { token: item.token } : {}),
          ...(item.heading ? { heading: true } : {}),
          ...(item.cites ? { cites: item.cites } : {}),
          ...(item.card ? { card: item.card } : {})
        }))
        const blockRef = source.block ?? {
          path: docPath,
          index: res.value.blockIndex,
          heading: res.value.heading
        }
        updateFlowRows(flow.id, (rows) => {
          const current = getSource(rows, speeches, at.r, at.c)
          if (!current || current.token !== source.token) return rows
          // Don't double-expand if already expanded while the read was in flight.
          const live = findExpandedBlock(rows, speeches, at)
          if (live && live.childRows.length > 0) return rows
          return (
            expandBlockRows(rows, speeches, at, items, {
              groupId,
              title: current.title ?? flow.attachment?.name,
              blockRef,
              docPath
            }) ?? rows
          )
        })
      } finally {
        inflight.current.delete(key)
      }
      return
    }

    // 4. CardMirror heading with no saved children and no attached blockfile.
    if (source.heading) {
      onNotice(
        'This block has no saved contents to expand. Reload the Autopilot plugin in CardMirror and send it again, or attach its .docx blockfile.'
      )
    }
  }

  return { toggleBlock }
}

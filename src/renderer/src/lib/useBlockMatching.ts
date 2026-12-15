import type { BlockSpeech } from '../../../shared/blockfile'
import { plural } from '../../../shared/text'
import { applyBlockMatches, buildExportRequest, collect2ACArguments } from './blockMatching'
import { speechesFor, type Flow, type FlowAttachment, type Row, type Speech } from './flows'
import { callAi, callBlockfile } from './ipc'
import { useInflight } from './useInflight'

interface Options {
  getFlows: () => Flow[]
  getActiveId: () => string | null
  getAbbreviations: () => string
  getRoundName: () => string
  setAttachment: (flowId: string, attachment: FlowAttachment | undefined) => void
  updateFlowRows: (flowId: string, fn: (rows: Row[]) => Row[]) => void
  onNotice: (text: string) => void
}

/**
 * Coordinates attaching a `.docx` blockfile to a flow, running the `match-blocks` AI skill
 * to fill 2NC / 1NR cells from 2AC arguments, and exporting the 2NC / 1NR into a new `.docx`.
 */
export function useBlockMatching({
  getFlows,
  getActiveId,
  getAbbreviations,
  getRoundName,
  setAttachment,
  updateFlowRows,
  onNotice
}: Options) {
  const matching = useInflight<string>()

  const attach = async (flowId?: string): Promise<FlowAttachment | null> => {
    const id = flowId ?? getActiveId()
    if (!id) {
      onNotice('Open a flow before attaching a blockfile.')
      return null
    }
    const res = await callBlockfile((api) => api.pick(), "Couldn't open the file picker.")
    if (!res.ok) {
      onNotice(res.error)
      return null
    }
    if (!res.value) return null
    const attachment: FlowAttachment = { path: res.value.path, name: res.value.name }
    setAttachment(id, attachment)
    const n = res.value.blocks.length
    onNotice(
      n === 0
        ? `Attached “${attachment.name}.docx” (no Level 3 block headings found).`
        : `Attached “${attachment.name}.docx” (${plural(n, 'block')}).`
    )
    return attachment
  }

  const detach = (flowId?: string) => {
    const id = flowId ?? getActiveId()
    if (!id) return
    const flow = getFlows().find((f) => f.id === id)
    if (!flow?.attachment) return
    setAttachment(id, undefined)
    onNotice(`Detached “${flow.attachment.name}.docx”.`)
  }

  const matchBlocks = async (speech: BlockSpeech) => {
    const id = getActiveId()
    const flow = getFlows().find((f) => f.id === id)
    if (!flow) return onNotice('Open a flow to match blocks.')
    if (matching.has(flow.id)) return

    let attachment = flow.attachment
    if (!attachment) {
      const picked = await attach(flow.id)
      if (!picked) return
      attachment = picked
    }

    const args = collect2ACArguments(flow.rows, speech)
    const unanswered = args.filter((a) => !a.answered)
    if (args.length === 0) return onNotice('There are no 2AC arguments on this flow to match.')
    if (unanswered.length === 0) return onNotice(`Every 2AC row already has an answer in the ${speech}.`)

    matching.set(flow.id, true)
    try {
      const file = await callBlockfile((api) => api.read(attachment.path), `Couldn't read “${attachment.name}.docx”.`)
      if (!file.ok) {
        onNotice(file.error)
        return
      }
      if (file.value.blocks.length === 0) {
        onNotice(`“${attachment.name}.docx” has no Level 3 block headings to match.`)
        return
      }

      const abbreviations = getAbbreviations().trim()
      const aiRes = await callAi('matchBlocks', {
        flowName: flow.name,
        speech,
        arguments: args,
        blocks: file.value.blocks,
        ...(abbreviations ? { abbreviations } : {})
      })

      if (!aiRes.ok) {
        onNotice(`Couldn't match blocks: ${aiRes.error.message}`)
        return
      }

      if (aiRes.data.matches.length === 0) {
        onNotice(`No blocks in “${attachment.name}.docx” matched with 90%+ confidence.`)
        return
      }

      const speeches = speechesFor(flow.side)
      let inserted = 0
      updateFlowRows(flow.id, (rows) => {
        const applied = applyBlockMatches(rows, speeches, speech, attachment!, file.value.blocks, aiRes.data.matches)
        inserted = applied.inserted
        return applied.rows
      })

      if (inserted === 0) {
        onNotice(`Matched blocks were skipped because those ${speech} cells are already filled.`)
      } else {
        onNotice(
          `Inserted ${plural(inserted, 'block')} into ${speech} (from ${plural(unanswered.length, '2AC argument')}).`
        )
      }
    } finally {
      matching.set(flow.id, null)
    }
  }

  const exportSpeech = async (speech: Speech, scope: 'active' | 'all' = 'all') => {
    const req = buildExportRequest(getFlows(), getActiveId(), speech, scope, getRoundName())
    if (!req) {
      onNotice(`There are no ${speech} arguments to export${scope === 'active' ? ' on this flow' : ''}.`)
      return
    }
    const res = await callBlockfile((api) => api.exportSpeech(req), `Couldn't export ${speech}.`)
    if (!res.ok) return onNotice(res.error)
    if (!res.value) return
    const { name, itemCount, missingBlocks } = res.value
    const missingNote =
      missingBlocks > 0
        ? ` (${plural(missingBlocks, 'block')} exported as heading only because the source file wasn't available)`
        : ''
    onNotice(`Exported ${plural(itemCount, `${speech} item`)} to “${name}.docx”${missingNote}.`)
  }

  return {
    attach,
    detach,
    matchBlocks,
    exportSpeech,
    isMatching: (flowId: string) => matching.current.has(flowId)
  }
}

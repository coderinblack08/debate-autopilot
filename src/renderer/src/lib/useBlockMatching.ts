import type { BlockMatch } from '../../../shared/ai'
import type { BlockSpeech } from '../../../shared/blockfile'
import { plural } from '../../../shared/text'
import { buildExportRequest, collect2ACArguments } from './blockMatching'
import { speechesFor, type Flow, type FlowAttachment, type Row, type Speech } from './flows'
import { callAi, callBlockfile } from './ipc'
import { applyPreambleAndMatches, resolvePreambleBlocks, type PreambleBlock } from './preamble'
import { useInflight } from './useInflight'

interface Options {
  getFlows: () => Flow[]
  getActiveId: () => string | null
  getAbbreviations: () => string
  getPreamble: (path: string) => PreambleBlock[]
  getRoundName: () => string
  setAttachment: (flowId: string, attachment: FlowAttachment | undefined) => void
  updateFlowRows: (flowId: string, fn: (rows: Row[]) => Row[]) => void
  onNotice: (text: string) => void
}

/**
 * Coordinates attaching a `.docx` blockfile to a flow, running the `match-blocks` AI skill
 * to fill 2NC / 1NR cells from 2AC arguments (plus any configured preamble blocks at the top),
 * and exporting the 2NC / 1NR into a new `.docx`.
 */
export function useBlockMatching({
  getFlows,
  getActiveId,
  getAbbreviations,
  getPreamble,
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

    const preambleEntries = getPreamble(attachment.path)
    const args = collect2ACArguments(flow.rows, speech)
    const unanswered = args.filter((a) => !a.answered)
    if (unanswered.length === 0 && preambleEntries.length === 0) {
      if (args.length === 0) return onNotice('There are no 2AC arguments on this flow to match.')
      return onNotice(`Every 2AC row already has an answer in the ${speech}.`)
    }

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

      const { resolved: resolvedPreambles, missing: missingPreambles } = resolvePreambleBlocks(
        preambleEntries,
        file.value.blocks
      )
      const missingNote =
        missingPreambles.length > 0
          ? ` (${plural(missingPreambles.length, 'preamble block')} not found in “${attachment.name}.docx”)`
          : ''

      const speeches = speechesFor(flow.side)
      let preambleInserted = 0
      let matchedInserted = 0
      const commit = (matches: BlockMatch[]) => {
        updateFlowRows(flow.id, (rows) => {
          const applied = applyPreambleAndMatches(
            rows,
            speeches,
            speech,
            attachment!,
            file.value.blocks,
            preambleEntries,
            matches
          )
          preambleInserted = applied.preambleInserted
          matchedInserted = applied.matchedInserted
          return applied.rows
        })
      }

      if (unanswered.length === 0) {
        commit([])
        if (preambleInserted > 0) {
          onNotice(`Inserted ${plural(preambleInserted, 'preamble block')} into ${speech}${missingNote}.`)
        } else if (missingPreambles.length > 0) {
          onNotice(
            `Configured preamble ${plural(missingPreambles.length, 'block')} couldn't be found in “${attachment.name}.docx”.`
          )
        } else {
          onNotice(
            args.length === 0
              ? 'There are no 2AC arguments on this flow to match.'
              : `Every 2AC row already has an answer in the ${speech}.`
          )
        }
        return
      }

      const preambleIndices = new Set(resolvedPreambles.map((b) => b.index))
      const matchCandidates = file.value.blocks.filter((b) => !preambleIndices.has(b.index))
      if (matchCandidates.length === 0) {
        commit([])
        if (preambleInserted > 0) {
          onNotice(`Inserted ${plural(preambleInserted, 'preamble block')} into ${speech}${missingNote}.`)
        } else {
          onNotice(`No other blocks in “${attachment.name}.docx” to match.`)
        }
        return
      }

      const abbreviations = getAbbreviations().trim()
      const aiRes = await callAi('matchBlocks', {
        flowName: flow.name,
        speech,
        arguments: args,
        blocks: matchCandidates,
        ...(abbreviations ? { abbreviations } : {})
      })

      if (!aiRes.ok) {
        if (resolvedPreambles.length > 0) commit([])
        if (preambleInserted > 0) {
          onNotice(
            `Inserted ${plural(preambleInserted, 'preamble block')} into ${speech}${missingNote}. Couldn't match 2AC arguments: ${aiRes.error.message}`
          )
        } else {
          onNotice(`Couldn't match blocks: ${aiRes.error.message}`)
        }
        return
      }

      commit(aiRes.data.matches)

      if (preambleInserted > 0 && matchedInserted > 0) {
        onNotice(
          `Inserted ${plural(preambleInserted, 'preamble block')} and ${plural(matchedInserted, 'matched block')} into ${speech}${missingNote}.`
        )
      } else if (preambleInserted > 0) {
        const matchDetail =
          aiRes.data.matches.length === 0
            ? 'no 2AC arguments matched with 75%+ confidence'
            : `matched ${speech} cells were already filled`
        onNotice(`Inserted ${plural(preambleInserted, 'preamble block')} into ${speech} (${matchDetail})${missingNote}.`)
      } else if (matchedInserted > 0) {
        onNotice(
          `Inserted ${plural(matchedInserted, 'block')} into ${speech} (from ${plural(unanswered.length, '2AC argument')})${missingNote}.`
        )
      } else if (aiRes.data.matches.length === 0) {
        onNotice(`No blocks in “${attachment.name}.docx” matched with 75%+ confidence${missingNote}.`)
      } else {
        onNotice(`Matched blocks were skipped because those ${speech} cells are already filled${missingNote}.`)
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

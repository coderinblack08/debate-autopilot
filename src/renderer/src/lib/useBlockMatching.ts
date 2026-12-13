import { useRef, useState } from 'react'
import type { BlockSpeech } from '../../../shared/blockfile'
import { applyBlockMatches, buildExportRequest, collect2ACArguments } from './blockMatching'
import { speechesFor, type Flow, type FlowAttachment, type Row, type Speech } from './flows'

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
  const [matchingFlows, setMatchingFlows] = useState<ReadonlySet<string>>(new Set())
  const inflight = useRef(new Set<string>())

  const mark = (flowId: string, on: boolean) => {
    if (on) inflight.current.add(flowId)
    else inflight.current.delete(flowId)
    setMatchingFlows(new Set(inflight.current))
  }

  const blockfileError = (err: unknown, fallback: string) => {
    const msg = err instanceof Error ? err.message : ''
    if (/No handler registered|Cannot read properties of undefined/i.test(msg)) {
      return 'Restart Debate Autopilot to finish loading blockfile support.'
    }
    return msg || fallback
  }

  const attach = async (flowId?: string): Promise<FlowAttachment | null> => {
    const id = flowId ?? getActiveId()
    if (!id) {
      onNotice('Open a flow before attaching a blockfile.')
      return null
    }
    if (!window.api?.blockfile) {
      onNotice('Restart Debate Autopilot to finish loading blockfile support.')
      return null
    }
    let res: Awaited<ReturnType<Window['api']['blockfile']['pick']>>
    try {
      res = await window.api.blockfile.pick()
    } catch (err) {
      onNotice(blockfileError(err, "Couldn't open the file picker."))
      return null
    }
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
        : `Attached “${attachment.name}.docx” (${n} ${n === 1 ? 'block' : 'blocks'}).`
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
    if (inflight.current.has(flow.id)) return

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

    if (!window.api?.blockfile) {
      onNotice('Restart Debate Autopilot to finish loading blockfile support.')
      return
    }

    mark(flow.id, true)
    try {
      let file: Awaited<ReturnType<Window['api']['blockfile']['read']>>
      try {
        file = await window.api.blockfile.read(attachment.path)
      } catch (err) {
        onNotice(blockfileError(err, `Couldn't read “${attachment.name}.docx”.`))
        return
      }
      if (!file.ok) {
        onNotice(file.error)
        return
      }
      if (file.value.blocks.length === 0) {
        onNotice(`“${attachment.name}.docx” has no Level 3 block headings to match.`)
        return
      }

      const aiRes = await window.api
        .ai('matchBlocks', {
          flowName: flow.name,
          speech,
          arguments: args,
          blocks: file.value.blocks,
          ...(getAbbreviations().trim() ? { abbreviations: getAbbreviations().trim() } : {})
        })
        .catch(() => ({
          ok: false as const,
          error: { code: 'internal' as const, message: 'Something went wrong. See the app logs.' }
        }))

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
          `Inserted ${inserted} ${inserted === 1 ? 'block' : 'blocks'} into ${speech} (from ${unanswered.length} 2AC ${unanswered.length === 1 ? 'argument' : 'arguments'}).`
        )
      }
    } finally {
      mark(flow.id, false)
    }
  }

  const exportSpeech = async (speech: Speech, scope: 'active' | 'all' = 'all') => {
    const req = buildExportRequest(getFlows(), getActiveId(), speech, scope, getRoundName())
    if (!req) {
      onNotice(`There are no ${speech} arguments to export${scope === 'active' ? ' on this flow' : ''}.`)
      return
    }
    if (!window.api?.blockfile) {
      onNotice('Restart Debate Autopilot to finish loading blockfile support.')
      return
    }
    let res: Awaited<ReturnType<Window['api']['blockfile']['exportSpeech']>>
    try {
      res = await window.api.blockfile.exportSpeech(req)
    } catch (err) {
      onNotice(blockfileError(err, `Couldn't export ${speech}.`))
      return
    }
    if (!res.ok) return onNotice(res.error)
    if (!res.value) return
    const { name, itemCount, missingBlocks } = res.value
    const missingNote =
      missingBlocks > 0
        ? ` (${missingBlocks} ${missingBlocks === 1 ? 'block' : 'blocks'} exported as heading only because the source file wasn't available)`
        : ''
    onNotice(`Exported ${itemCount} ${speech} ${itemCount === 1 ? 'item' : 'items'} to “${name}.docx”${missingNote}.`)
  }

  return {
    attach,
    detach,
    matchBlocks,
    exportSpeech,
    isMatching: (flowId: string) => matchingFlows.has(flowId)
  }
}

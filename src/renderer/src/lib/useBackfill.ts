import { useRef, useState } from 'react'
import type { BackfillSpeech, ParsedSpeech } from '../../../shared/backfill/types'
import { overwrittenFlows, type OverwriteInfo, type SectionAssignment } from './backfill'
import { assignmentsFromPlan, fallbackAssignments, flowSummaries, outlineFor } from './backfillPlan'
import type { Flow } from './flows'
import { callAi } from './ipc'

export interface PendingBackfill {
  speech: BackfillSpeech
  parsed: ParsedSpeech
  assignments: SectionAssignment[]
  overwrites: OverwriteInfo[]
  note?: string
}

interface Options {
  /** The round's flows as they are now. Read again after Claude answers, since the user may have kept flowing. */
  getFlows: () => Flow[]
  /** Write the assignments into the flows. `note` goes on the end of the toast. */
  onApply: (speech: BackfillSpeech, parsed: ParsedSpeech, assignments: SectionAssignment[], note?: string) => void
  onNotice: (text: string) => void
}

const FALLBACK_NOTE = "Claude wasn't available, so positions were matched by their headings."

/**
 * Backfill a speech from its document: pick the file, have Claude split it into positions
 * and match them to flows, then write them in. The one question asked is whether to
 * replace cells the user already has in that speech's column.
 */
export function useBackfill({ getFlows, onApply, onNotice }: Options) {
  const [status, setStatus] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingBackfill | null>(null)
  const busy = useRef(false)

  const start = async (speech: BackfillSpeech) => {
    if (busy.current) return
    const picked = await window.api.pickSpeechDoc(speech)
    if (!picked.ok) return onNotice(picked.error)
    if (!picked.value) return
    const parsed = picked.value

    busy.current = true
    setStatus(`Reading the ${speech}…`)
    let assignments: SectionAssignment[]
    let note: string | undefined
    try {
      const res = await callAi('planBackfill', {
        speech,
        outline: outlineFor(parsed.blocks),
        flows: flowSummaries(getFlows())
      })
      const flows = getFlows()
      if (res.ok) assignments = assignmentsFromPlan(parsed.blocks, res.data, flows)
      else {
        assignments = fallbackAssignments(parsed.blocks, flows, speech)
        note = FALLBACK_NOTE
      }
    } finally {
      busy.current = false
      setStatus(null)
    }

    if (!assignments.length) return onNotice(`Couldn't find any positions in ${parsed.fileName}.`)
    const overwrites = overwrittenFlows(assignments, getFlows(), speech)
    if (overwrites.length) setPending({ speech, parsed, assignments, overwrites, note })
    else onApply(speech, parsed, assignments, note)
  }

  const confirm = () => {
    if (!pending) return
    setPending(null)
    onApply(pending.speech, pending.parsed, pending.assignments, pending.note)
  }

  return { start, status, pending, confirm, cancel: () => setPending(null) }
}

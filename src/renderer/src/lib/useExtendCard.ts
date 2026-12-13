import { useRef, useState } from 'react'
import { cardRequest, extendingLabel, findCard, noCardMessage, placeExtension, type PendingExtension } from './extendCard'
import { nextSameSide } from './extend'
import { speechesFor, speechSide, type Flow, type Row } from './flows'
import { getCell, getSource, type Pos } from './grid'

interface Options {
  /** Apply an edit to one flow's rows, with undo, whether or not it's the open flow. */
  updateFlowRows: (flowId: string, fn: (rows: Row[]) => Row[]) => void
  onNotice: (text: string) => void
}

const keyOf = (flowId: string, token: string) => `${flowId}\n${token}`

/**
 * Cmd+E on a card cell: send the card to Claude and write the extension it returns into the
 * same team's next speech. The request runs in the background, so the user can keep flowing
 * (or switch flows) while the destination cell and statusbar show progress; the result goes
 * to the flow it came from, wherever the card has moved to by then.
 */
export function useExtendCard({ updateFlowRows, onNotice }: Options) {
  const [pending, setPending] = useState<ReadonlyMap<string, PendingExtension>>(new Map())
  const inflight = useRef(new Map<string, PendingExtension>())
  /** Whether the latest send came from a plugin too old to read cards. */
  const stalePlugin = useRef(false)

  const mark = (key: string, info: PendingExtension | null) => {
    if (info) inflight.current.set(key, info)
    else inflight.current.delete(key)
    setPending(new Map(inflight.current))
  }

  /** Tokens of this flow's cards that are being extended, for the grid's pending indicators. */
  const pendingIn = (flowId: string): ReadonlySet<string> =>
    new Set([...pending.keys()].flatMap((k) => (k.startsWith(`${flowId}\n`) ? [k.slice(flowId.length + 1)] : [])))

  /** Short statusbar summary of all in-flight card extensions across flows, or null when idle. */
  const status = extendingLabel([...pending.values()])

  /**
   * Returns false when the cell isn't a card, so the caller extends it as text instead.
   * Everything else, including failures, is handled here.
   */
  const extendCard = (flow: Flow, at: Pos): boolean => {
    const speeches = speechesFor(flow.side)
    const source = getSource(flow.rows, speeches, at.r, at.c)
    if (!source) return false
    const req = cardRequest(getCell(flow.rows, speeches, at.r, at.c), source)
    if (!req) {
      onNotice(noCardMessage(stalePlugin.current))
      return true
    }
    const tc = nextSameSide(speeches, at.c)
    if (tc < 0) {
      const from = speeches[at.c]
      onNotice(`The ${from} is the ${speechSide(from)}'s last speech, so there's nowhere to extend it.`)
      return true
    }
    const key = keyOf(flow.id, source.token)
    if (inflight.current.has(key)) return true

    mark(key, { cite: req.cite, to: speeches[tc] })
    const request = window.api.ai('extendCard', req).catch(() => ({
      ok: false as const,
      error: { code: 'internal' as const, message: 'Something went wrong. See the app logs.' }
    }))
    void request.then((res) => {
      mark(key, null)
      if (!res.ok) return onNotice(`Couldn't extend the card: ${res.error.message}`)
      updateFlowRows(flow.id, (rows) => {
        const now = findCard(rows, speeches, source.token, at)
        if (!now) {
          onNotice('The card was deleted before its extension was ready.')
          return rows
        }
        const placed = placeExtension(rows, speeches, now, res.data.text)
        if (!placed.ok) {
          onNotice(placed.error)
          return rows
        }
        return placed.rows
      })
    })
    return true
  }

  /** Call on every send from CardMirror, with whether it came from a plugin that can't read cards. */
  const noteSend = (withoutCards: boolean) => {
    stalePlugin.current = withoutCards
  }

  return { extendCard, pendingIn, status, noteSend }
}

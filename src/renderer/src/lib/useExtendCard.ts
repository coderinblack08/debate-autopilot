import { useRef, useState } from 'react'
import { cardRequest, extendingLabel, noCardMessage, type PendingExtension } from './extendCard'
import { speechesFor, type Flow } from './flows'
import { getCell, getSource, type Pos } from './grid'

interface Options {
  onNotice: (text: string) => void
}

const keyOf = (flowId: string, token: string) => `${flowId}\n${token}`

/**
 * Cmd+E on a card cell: send the card to Claude and copy the extension it returns to the
 * clipboard. The request runs in the background so the user can keep flowing while the
 * source cell tint and statusbar show progress, followed by a toast once it's copied.
 */
export function useExtendCard({ onNotice }: Options) {
  const [pending, setPending] = useState<ReadonlyMap<string, PendingExtension>>(new Map())
  const inflight = useRef(new Map<string, PendingExtension>())
  /** Whether the latest send came from a plugin too old to read cards. */
  const stalePlugin = useRef(false)

  const mark = (key: string, info: PendingExtension | null) => {
    if (info) inflight.current.set(key, info)
    else inflight.current.delete(key)
    setPending(new Map(inflight.current))
  }

  /** Tokens of this flow's cards that are being extended, for the grid's source-cell tint. */
  const pendingIn = (flowId: string): ReadonlySet<string> =>
    new Set([...pending.keys()].flatMap((k) => (k.startsWith(`${flowId}\n`) ? [k.slice(flowId.length + 1)] : [])))

  /** Short statusbar summary of all in-flight card extensions across flows, or null when idle. */
  const status = extendingLabel([...pending.values()])

  const extendCard = (flow: Flow, at: Pos): void => {
    const speeches = speechesFor(flow.side)
    const source = getSource(flow.rows, speeches, at.r, at.c)
    if (!source || source.heading) {
      onNotice("This cell isn't a card from CardMirror.")
      return
    }
    const req = cardRequest(getCell(flow.rows, speeches, at.r, at.c), source)
    if (!req) {
      onNotice(noCardMessage(stalePlugin.current))
      return
    }
    const key = keyOf(flow.id, source.token)
    if (inflight.current.has(key)) return

    mark(key, { cite: req.cite })
    const request = window.api.ai('extendCard', req).catch(() => ({
      ok: false as const,
      error: { code: 'internal' as const, message: 'Something went wrong. See the app logs.' }
    }))
    void request.then(async (res) => {
      mark(key, null)
      if (!res.ok) return onNotice(`Couldn't extend the card: ${res.error.message}`)
      try {
        await window.api.writeClipboard(res.data.text)
        onNotice('Extension saved to clipboard.')
      } catch {
        onNotice("Couldn't copy the extension to the clipboard.")
      }
    })
  }

  /** Call on every send from CardMirror, with whether it came from a plugin that can't read cards. */
  const noteSend = (withoutCards: boolean) => {
    stalePlugin.current = withoutCards
  }

  return { extendCard, pendingIn, status, noteSend }
}

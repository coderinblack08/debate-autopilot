import { useRef } from 'react'
import { extendCardAction, extendingLabel, type PendingExtension } from './extendCard'
import { speechesFor, type Flow } from './flows'
import { getCell, getSource, type Pos } from './grid'
import { callAi } from './ipc'
import { useInflight } from './useInflight'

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
  const inflight = useInflight<string, PendingExtension>()
  const pending = inflight.current
  /** Whether the latest send came from a plugin too old to read cards. */
  const stalePlugin = useRef(false)

  /**
   * Tokens of this flow's cards that are being extended, for the grid's source-cell tint.
   * The same set until something starts or finishes, so the grid's memoized rows don't all
   * re-render on every app render.
   */
  const pendingSets = useRef({ from: pending, sets: new Map<string, ReadonlySet<string>>() })
  const pendingIn = (flowId: string): ReadonlySet<string> => {
    if (pendingSets.current.from !== pending) pendingSets.current = { from: pending, sets: new Map() }
    const { sets } = pendingSets.current
    let set = sets.get(flowId)
    if (!set) {
      set = new Set([...pending.keys()].flatMap((k) => (k.startsWith(`${flowId}\n`) ? [k.slice(flowId.length + 1)] : [])))
      sets.set(flowId, set)
    }
    return set
  }

  /** Short statusbar summary of all in-flight card extensions across flows, or null when idle. */
  const status = extendingLabel([...pending.values()])

  const extendCard = (flow: Flow, at: Pos): void => {
    const speeches = speechesFor(flow.side)
    const source = getSource(flow.rows, speeches, at.r, at.c)
    const action = extendCardAction(getCell(flow.rows, speeches, at.r, at.c), source, stalePlugin.current)
    if (action.kind === 'ignore') return
    if (action.kind === 'notice') {
      onNotice(action.message)
      return
    }
    const req = action.request
    const key = keyOf(flow.id, source!.token)
    if (inflight.has(key)) return

    inflight.set(key, { cite: req.cite })
    void callAi('extendCard', req).then(async (res) => {
      inflight.set(key, null)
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

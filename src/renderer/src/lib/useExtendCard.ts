import { useRef } from 'react'
import type { FlowRequest } from './cardmirror'
import {
  executeCardExtension,
  extendCardAction,
  extendingLabel,
  nextStalePlugin,
  type PendingExtension
} from './extendCard'
import { speechesFor, type Flow } from './flows'
import { getCell, getSource, type Pos } from './grid'
import { callAi, callBlockfile, RESTART_FOR_BLOCKFILES } from './ipc'
import { useInflight } from './useInflight'

interface Options {
  onNotice: (text: string) => void
}

const keyOf = (flowId: string, token: string) => `${flowId}\n${token}`

/**
 * Cmd+E on a card cell: send the card to Claude and copy the extension it returns to the
 * clipboard. The request runs in the background so the user can keep flowing while the
 * source cell tint and statusbar show progress, followed by a toast once it's copied.
 * If a card arrived without stored evidence, falls back to reading it from an attached `.docx`.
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
    const action = extendCardAction(
      getCell(flow.rows, speeches, at.r, at.c),
      source,
      stalePlugin.current,
      flow.attachment?.path
    )
    if (action.kind === 'ignore') return
    if (action.kind === 'notice') {
      onNotice(action.message)
      return
    }
    const key = keyOf(flow.id, source!.token)
    if (inflight.has(key)) return

    inflight.set(key, { cite: action.kind === 'extend' ? action.request.cite : action.cite })
    void executeCardExtension(
      action,
      { source: source!, stalePlugin: stalePlugin.current, restartMessage: RESTART_FOR_BLOCKFILES },
      {
        readCard: (docPath, tag, cite) =>
          callBlockfile((api) => api.readCard(docPath, tag, cite), "Couldn't read the attached blockfile."),
        extend: (req) => callAi('extendCard', req),
        writeClipboard: (text) => window.api.writeClipboard(text)
      }
    )
      .then((notice) => onNotice(notice))
      .finally(() => inflight.set(key, null))
  }

  /** Call on every send from CardMirror so stale-plugin status sticks until a current plugin sends. */
  const noteSend = (req: FlowRequest) => {
    stalePlugin.current = nextStalePlugin(stalePlugin.current, req)
  }

  return { extendCard, pendingIn, status, noteSend }
}

import { useEffect, useState } from 'react'
import type { UpdateState } from '../../../shared/update'

/** The version waiting to be installed, or null. Follows the main process, which does the checking. */
export function useUpdate(): string | null {
  const [state, setState] = useState<UpdateState>({ kind: 'idle' })
  useEffect(() => {
    let live = true
    const off = window.api.update.onState(setState)
    void window.api.update.get().then((s) => live && setState(s))
    return () => {
      live = false
      off()
    }
  }, [])
  return state.kind === 'ready' || state.kind === 'manual' ? state.version : null
}

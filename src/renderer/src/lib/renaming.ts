import { useEffect, useRef, useState } from 'react'

/**
 * Which flow's name is being edited in place (Cmd+R, double-click, the palette), if any.
 * When a rename ends with nothing else focused (Enter, Escape, a click on empty space),
 * the keyboard goes back to the grid, so typing and shortcuts keep working.
 */
export function useRenaming(focusGrid: () => void) {
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const wasRenaming = useRef(false)
  useEffect(() => {
    if (wasRenaming.current && !renamingId && document.activeElement === document.body) focusGrid()
    wasRenaming.current = renamingId !== null
  }, [renamingId, focusGrid])
  return [renamingId, setRenamingId] as const
}

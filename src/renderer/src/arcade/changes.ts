/**
 * Which cells just got something worth a burst of particles: new text, an extension mark
 * (Cmd+E) or a highlight (Cmd+H). Pure, so it's tested without a renderer.
 */
import type { Row, Speech } from '@/lib/flows'

export interface CellChange {
  kind: 'text' | 'extend' | 'highlight'
  r: number
  c: number
}

const filled = (row: Row | undefined, s: Speech) => Boolean(row?.[s]?.trim())

/** Cells that changed for the better between two versions of the same flow's rows. */
export function newCells(prev: Row[], next: Row[], speeches: Speech[]): CellChange[] {
  // Row deletes shift everything up; diffing cell by cell would read that as a wave of new
  // cells, so a shorter flow celebrates nothing.
  if (next.length < prev.length) return []
  const changes: CellChange[] = []
  for (let r = 0; r < next.length; r++) {
    const a = prev[r]
    const b = next[r]
    if (a === b) continue
    speeches.forEach((s, c) => {
      if (!filled(a, s) && filled(b, s)) changes.push({ kind: 'text', r, c })
      if (!a?.ext?.[s] && b?.ext?.[s]) changes.push({ kind: 'extend', r, c })
      if (!a?.hl?.[s] && b?.hl?.[s]) changes.push({ kind: 'highlight', r, c })
    })
  }
  return changes
}

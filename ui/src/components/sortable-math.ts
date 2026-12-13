/**
 * Geometry for SortableList's drag-to-reorder. Positions are measured along the list's axis,
 * once, when the drag starts, in the list's scroll content, so scrolling mid-drag doesn't
 * change them.
 */

/** Where one item sits along the list's axis: its offset and its size. */
export interface Slot {
  start: number
  size: number
}

const end = (s: Slot) => s.start + s.size
const center = (s: Slot) => s.start + s.size / 2

/** The spacing between items (flex `gap`), read from the dragged item and a neighbor. */
export function gapAround(slots: Slot[], from: number): number {
  if (slots.length < 2) return 0
  return from < slots.length - 1 ? slots[from + 1].start - end(slots[from]) : slots[from].start - end(slots[from - 1])
}

/** Keeps the dragged item inside the list: it can travel from the first slot's start to the last slot's end. */
export function clampDelta(slots: Slot[], from: number, delta: number): number {
  const min = slots[0].start - slots[from].start
  const max = end(slots[slots.length - 1]) - end(slots[from])
  return Math.min(max, Math.max(min, delta))
}

/**
 * The index the dragged item lands at when it's moved `delta` from its slot. It passes a
 * neighbor once it covers half of it: its leading edge crosses that neighbor's center. That
 * depends only on where it is, not which way it last moved, so it never flickers between two
 * answers at a boundary.
 */
export function targetIndex(slots: Slot[], from: number, delta: number): number {
  const lead = end(slots[from]) + delta
  const trail = slots[from].start + delta
  let to = from
  for (let i = from + 1; i < slots.length && lead > center(slots[i]); i++) to = i
  for (let i = from - 1; i >= 0 && trail < center(slots[i]); i--) to = i
  return to
}

/** How far item `i` moves aside to open the dragged item's slot at `to`. The dragged item itself gets 0. */
export function shiftFor(slots: Slot[], from: number, to: number, i: number): number {
  const pitch = slots[from].size + gapAround(slots, from)
  if (from < i && i <= to) return -pitch
  if (to <= i && i < from) return pitch
  return 0
}

/** Where the dragged item's slot at `to` is, relative to its slot at `from`. */
export function dropOffset(slots: Slot[], from: number, to: number): number {
  if (to > from) return end(slots[to]) - end(slots[from])
  return slots[to].start - slots[from].start
}

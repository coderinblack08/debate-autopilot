/**
 * Geometry for SortableList's insertion line. A list of n items has n + 1 gaps: gap 0 is
 * before the first item, gap n is after the last.
 */

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** How far (px) the pointer may stray sideways from the list before the drag stops counting. */
export const REACH = 48

/**
 * The gap the pointer is in: the number of items whose center it has passed along the list's
 * axis. Null when the pointer is more than REACH away from the list across that axis, which
 * is how a drag is abandoned without letting go.
 */
export function gapAt(boxes: Box[], axis: 'x' | 'y', pointer: { x: number; y: number }): number | null {
  if (boxes.length === 0) return null
  const [along, size, across, thickness] =
    axis === 'x' ? (['left', 'width', 'top', 'height'] as const) : (['top', 'height', 'left', 'width'] as const)
  const p = axis === 'x' ? pointer.x : pointer.y
  const q = axis === 'x' ? pointer.y : pointer.x
  const near = Math.min(...boxes.map((b) => b[across]))
  const far = Math.max(...boxes.map((b) => b[across] + b[thickness]))
  if (q < near - REACH || q > far + REACH) return null
  return boxes.filter((b) => b[along] + b[size] / 2 < p).length
}

/**
 * The index the item at `from` ends up at when dropped in `gap`, or null when it wouldn't
 * move: the gaps on either side of an item both leave it where it is.
 */
export function dropIndex(from: number, gap: number | null): number | null {
  if (gap === null || gap === from || gap === from + 1) return null
  return gap > from ? gap - 1 : gap
}

/**
 * Which item the line for `gap` is drawn against in a list of `count`, and on which side:
 * before the item that follows the gap, or after the last item for the final gap. `end` marks
 * the two gaps at the ends of the list, which have no neighbor on the far side.
 */
export function lineAnchor(count: number, gap: number): { index: number; after: boolean; end: boolean } {
  const after = gap >= count
  return { index: after ? count - 1 : gap, after, end: gap === 0 || after }
}

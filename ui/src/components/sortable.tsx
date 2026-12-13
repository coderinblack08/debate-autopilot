import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Collision,
  type CollisionDetection,
  type Modifier
} from '@dnd-kit/core'
import { dropIndex, gapAt, lineAnchor } from './sortable-math'

/** Show the grabbing hand everywhere while a drag is in progress, not just over the item. */
const setGrabbing = (on: boolean) => {
  document.documentElement.style.cursor = on ? 'grabbing' : ''
}

/** The side of an item the insertion line is drawn on; theme.css styles `[data-drop]`. */
type DropSide = 'left' | 'right' | 'top' | 'bottom'

interface SortableState {
  /** True while any item in the list is being dragged. */
  dragging: boolean
  /** The item the insertion line is drawn against, when dropping now would move something. */
  line: { id: string; side: DropSide; end: boolean } | null
}

const SortableState = createContext<SortableState>({ dragging: false, line: null })

/**
 * Hangs the chip below and to the right of the pointer, like a native drag image, instead of
 * over the item it came from, so it never covers the line it's being aimed at.
 */
const hangFromPointer: Modifier = ({ activatorEvent, activeNodeRect, transform }) => {
  if (!activeNodeRect || !activatorEvent || !('clientX' in activatorEvent)) return transform
  const { clientX, clientY } = activatorEvent as MouseEvent
  return {
    ...transform,
    x: transform.x + clientX - activeNodeRect.left + 12,
    y: transform.y + clientY - activeNodeRect.top + 14
  }
}
const overlayModifiers = [hangFromPointer]

const gapOf = (collisions: Collision[] | null): number | null => collisions?.[0]?.data?.gap ?? null

/**
 * Makes the items inside it (TabStripItem / SidebarItem with a `sortId`) reorderable by drag.
 * It renders no DOM in the list. A drag starts after 4px of movement, so clicks and
 * double-clicks still work. Nothing moves until the drop: the dragged item dims in place, a
 * line marks the gap it will land in, and the list auto-scrolls when you drag past its edge.
 * Dragging well away from the list, or pressing Escape, leaves the order alone.
 */
export function SortableList({
  items,
  axis,
  onReorder,
  overlay,
  children
}: {
  /** The items' `sortId`s, in their current order. */
  items: string[]
  axis: 'x' | 'y'
  /** Called once on drop with the dragged item's old and new index. */
  onReorder: (from: number, to: number) => void
  /** What to show in the chip that follows the pointer, for the item being dragged. */
  overlay?: (id: string) => ReactNode
  children: ReactNode
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  const [active, setActive] = useState<string | null>(null)
  const [gap, setGap] = useState<number | null>(null)

  // Instead of an item to swap with, a "collision" here is the gap under the pointer. It's
  // measured from the live DOM so it stays right while the list auto-scrolls.
  const detect = useCallback<CollisionDetection>(
    ({ droppableContainers, pointerCoordinates }) => {
      if (!pointerCoordinates) return []
      const boxes = []
      for (const id of items) {
        const node = droppableContainers.find((c) => c.id === id)?.node.current
        if (!node) return []
        boxes.push(node.getBoundingClientRect())
      }
      const at = gapAt(boxes, axis, pointerCoordinates)
      return at === null ? [] : [{ id: items[Math.min(at, items.length - 1)], data: { gap: at } }]
    },
    [items, axis]
  )

  const stop = () => {
    setGrabbing(false)
    setActive(null)
    setGap(null)
  }

  const from = active === null ? -1 : items.indexOf(active)
  const anchor = from >= 0 && gap !== null && dropIndex(from, gap) !== null ? lineAnchor(items.length, gap) : null
  const lineId = anchor && items[anchor.index]
  const side: DropSide = axis === 'x' ? (anchor?.after ? 'right' : 'left') : anchor?.after ? 'bottom' : 'top'
  const end = anchor?.end ?? false
  const state = useMemo<SortableState>(
    () => ({ dragging: active !== null, line: lineId ? { id: lineId, side, end } : null }),
    [active, lineId, side, end]
  )

  return (
    <DndContext
      sensors={sensors}
      // Keep dnd-kit's screen-reader nodes out of the list, which counts its children.
      accessibility={{ container: document.body }}
      collisionDetection={detect}
      onDragStart={({ active }) => {
        setGrabbing(true)
        setActive(String(active.id))
      }}
      onDragMove={({ collisions }) => setGap(gapOf(collisions))}
      onDragCancel={stop}
      onDragEnd={({ active, collisions }) => {
        stop()
        const from = items.indexOf(String(active.id))
        const to = dropIndex(from, gapOf(collisions))
        if (from >= 0 && to !== null) onReorder(from, to)
      }}
    >
      <SortableState value={state}>{children}</SortableState>
      {overlay &&
        // In the body, so the list's scroller can't clip it and the list's child count holds.
        createPortal(
          <DragOverlay dropAnimation={null} modifiers={overlayModifiers} zIndex={50}>
            {active !== null && (
              <div
                data-slot="sortable-overlay"
                className="flex h-6.5 w-max max-w-64 items-center gap-2 rounded-md border bg-popover px-2.5 whitespace-nowrap text-popover-foreground shadow-md"
              >
                {overlay(active)}
              </div>
            )}
          </DragOverlay>,
          document.body
        )}
    </DndContext>
  )
}

/** Props a sortable item spreads onto its root element. */
export interface SortableItemProps {
  ref: (el: HTMLElement | null) => void
  style: CSSProperties
  'data-dragging'?: true
  'data-drop'?: DropSide
  'data-drop-end'?: true
  onPointerDown?: (e: PointerEvent) => void
  onKeyDown?: (e: KeyboardEvent) => void
}

/** Wires one item into the enclosing SortableList and hands its props to `children`. */
export function SortableItem({
  id,
  disabled,
  children
}: {
  id: string
  disabled?: boolean
  children: (props: SortableItemProps) => ReactElement
}) {
  const { dragging, line } = useContext(SortableState)
  const { setNodeRef: setDragNode, listeners, isDragging } = useDraggable({ id, disabled })
  const { setNodeRef: setDropNode } = useDroppable({ id })
  const ref = useCallback(
    (el: HTMLElement | null) => {
      setDragNode(el)
      setDropNode(el)
    },
    [setDragNode, setDropNode]
  )
  const here = line?.id === id ? line : null
  return children({
    ref,
    // No hover states or pointer cursors on the list mid-drag; the sensor listens on the document.
    style: dragging ? { pointerEvents: 'none' } : {},
    'data-dragging': isDragging || undefined,
    'data-drop': here?.side,
    'data-drop-end': here?.end || undefined,
    ...(listeners as Pick<SortableItemProps, 'onPointerDown' | 'onKeyDown'>)
  })
}

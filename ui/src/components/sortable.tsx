import {
  createContext,
  useContext,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { DndContext, DragOverlay, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { restrictToHorizontalAxis, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

/**
 * Show the grabbing hand everywhere while a drag is in progress, not just over the item.
 * theme.css forces it on every element, since buttons, tabs and cells set cursors of their own.
 */
const setGrabbing = (on: boolean) => {
  document.documentElement.toggleAttribute('data-grabbing', on)
}

/**
 * How neighbors slide aside and how a dropped item settles. This is the app's one piece of
 * motion (see theme.css): without it a reorder gives no cue about where the item will land.
 */
const SLIDE = { duration: 150, easing: 'cubic-bezier(0.2, 0, 0, 1)' }

/**
 * Scroll the list only while the pointer is in the last few percent of it (about the width of
 * the tab strip's faded edge), and gently: up to 3px every 5ms at the edge, faster past it.
 * dnd-kit's default zone is the outer 20% at up to 10px per tick, so picking up any tab near
 * the end of a full strip sent the strip racing away before you'd moved it anywhere.
 */
const AUTO_SCROLL = { threshold: { x: 0.04, y: 0.06 }, acceleration: 3 }

const horizontal = [restrictToHorizontalAxis]
const vertical = [restrictToVerticalAxis]

/** Whether the enclosing list animates; false when the system asks for reduced motion. */
const Motion = createContext(true)

/**
 * Makes the items inside it (TabStripItem / SidebarItem with a `sortId`) reorderable by drag.
 * It renders no DOM in the list. A drag starts after 4px of movement, so clicks and
 * double-clicks still work. The dragged item lifts out and follows the pointer along the
 * list's axis, the other items slide aside to open the slot it will land in, and it settles
 * into that slot on drop. Holding it at the list's very edge scrolls the list, and Escape
 * cancels. With "reduce motion" on, the same things happen without the sliding.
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
  /** Renders the lifted copy of an item that follows the pointer: the same item with `lifted`. */
  overlay: (id: string) => ReactNode
  children: ReactNode
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  const [active, setActive] = useState<string | null>(null)
  const [motion] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  const stop = () => {
    setGrabbing(false)
    setActive(null)
  }

  return (
    <DndContext
      sensors={sensors}
      // Keep dnd-kit's screen-reader nodes out of the list, which counts its children.
      accessibility={{ container: document.body }}
      collisionDetection={closestCenter}
      autoScroll={AUTO_SCROLL}
      modifiers={axis === 'x' ? horizontal : vertical}
      onDragStart={({ active }) => {
        setGrabbing(true)
        setActive(String(active.id))
      }}
      onDragCancel={stop}
      onDragEnd={({ active, over }) => {
        stop()
        if (!over || active.id === over.id) return
        onReorder(items.indexOf(String(active.id)), items.indexOf(String(over.id)))
      }}
    >
      <SortableContext items={items} strategy={axis === 'x' ? horizontalListSortingStrategy : verticalListSortingStrategy}>
        <Motion value={motion}>{children}</Motion>
      </SortableContext>
      {/* In the body, so the list's scroller can't clip the lifted item and the list's child count holds. */}
      {createPortal(
        <DragOverlay dropAnimation={motion ? SLIDE : null} zIndex={50}>
          {active !== null && overlay(active)}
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
  const motion = useContext(Motion)
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({
    id,
    disabled,
    transition: motion ? SLIDE : null
  })
  return children({
    ref: setNodeRef,
    // The item being dragged gets a transform too: it travels, hidden, to the slot it will land in.
    style: { transform: CSS.Translate.toString(transform), transition },
    'data-dragging': isDragging || undefined,
    ...(listeners as Pick<SortableItemProps, 'onPointerDown' | 'onKeyDown'>)
  })
}

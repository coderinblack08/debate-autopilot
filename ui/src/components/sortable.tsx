import type { CSSProperties, KeyboardEvent, PointerEvent, ReactElement, ReactNode } from 'react'
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { restrictToHorizontalAxis, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

/** Show the grabbing hand everywhere while a drag is in progress, not just over the item. */
const setGrabbing = (on: boolean) => {
  document.documentElement.style.cursor = on ? 'grabbing' : ''
}

/**
 * Makes the items inside it (TabStripItem / SidebarItem with a `sortId`) reorderable by drag.
 * It renders no DOM of its own. A drag starts after 4px of movement, so clicks and double-clicks
 * still work; the other items snap into place with no animation, and the list auto-scrolls when
 * you drag past its edge.
 */
export function SortableList({
  items,
  axis,
  onReorder,
  children
}: {
  /** The items' `sortId`s, in their current order. */
  items: string[]
  axis: 'x' | 'y'
  /** Called once on drop with the dragged item's old and new index. */
  onReorder: (from: number, to: number) => void
  children: ReactNode
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  return (
    <DndContext
      sensors={sensors}
      // Keep dnd-kit's screen-reader nodes out of the list, which counts its children.
      accessibility={{ container: document.body }}
      collisionDetection={closestCenter}
      modifiers={[axis === 'x' ? restrictToHorizontalAxis : restrictToVerticalAxis]}
      onDragStart={() => setGrabbing(true)}
      onDragCancel={() => setGrabbing(false)}
      onDragEnd={({ active, over }) => {
        setGrabbing(false)
        if (!over || active.id === over.id) return
        onReorder(items.indexOf(String(active.id)), items.indexOf(String(over.id)))
      }}
    >
      <SortableContext items={items} strategy={axis === 'x' ? horizontalListSortingStrategy : verticalListSortingStrategy}>
        {children}
      </SortableContext>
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
  // transition: null keeps reordering instant: neighbors jump to their new slots.
  const { setNodeRef, listeners, transform, isDragging } = useSortable({ id, disabled, transition: null })
  return children({
    ref: setNodeRef,
    style: { transform: CSS.Translate.toString(transform) },
    'data-dragging': isDragging || undefined,
    ...(listeners as Pick<SortableItemProps, 'onPointerDown' | 'onKeyDown'>)
  })
}

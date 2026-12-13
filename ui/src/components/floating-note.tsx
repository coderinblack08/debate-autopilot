import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { X } from 'lucide-react'
import { cn } from '../cn'
import {
  clampNoteRect,
  defaultNoteRect,
  moveNoteRect,
  resizeNoteRect,
  type NoteRect,
  type ResizeEdge,
  type Viewport
} from './floating-note-math'

const CURSORS: Record<ResizeEdge, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize'
}

// Invisible hit areas along each edge and corner; the note shows no resize chrome.
const HANDLES: { edge: ResizeEdge; className: string }[] = [
  { edge: 'n', className: '-top-1 right-2.5 left-2.5 h-2 cursor-ns-resize' },
  { edge: 's', className: '-bottom-1 right-2.5 left-2.5 h-2 cursor-ns-resize' },
  { edge: 'e', className: 'top-2.5 -right-1 bottom-2.5 w-2 cursor-ew-resize' },
  { edge: 'w', className: 'top-2.5 bottom-2.5 -left-1 w-2 cursor-ew-resize' },
  { edge: 'nw', className: '-top-1 -left-1 size-3 cursor-nwse-resize' },
  { edge: 'ne', className: '-top-1 -right-1 size-3 cursor-nesw-resize' },
  { edge: 'sw', className: '-bottom-1 -left-1 size-3 cursor-nesw-resize' },
  { edge: 'se', className: '-right-1 -bottom-1 size-3 cursor-nwse-resize' }
]

const windowViewport = (): Viewport =>
  typeof window === 'undefined' ? { width: 1200, height: 800 } : { width: window.innerWidth, height: window.innerHeight }

export interface FloatingNoteProps {
  /** Note text. */
  value: string
  onChange: (value: string) => void
  /** Label in the drag strip. Defaults to "Notes". */
  title?: string
  placeholder?: string
  /** Saved position and size; omitted or null places the note in the bottom-right corner. */
  rect?: NoteRect | null
  /** Called once when a drag or resize finishes. */
  onRectChange?: (rect: NoteRect) => void
  /** Shows a close button in the drag strip. */
  onClose?: () => void
  /** Called when Escape is pressed in the editor (e.g. to return focus to the flow). */
  onEscape?: () => void
  /** Focus the editor on mount with the caret at the end. Defaults to true. */
  autoFocus?: boolean
  /**
   * 'viewport' (default) floats fixed above the whole window;
   * 'parent' floats absolutely inside its positioned ancestor (for embedded demos).
   */
  bounds?: 'viewport' | 'parent'
  className?: string
}

/** A plain text panel that floats above everything, dragged by its top strip and resized from any edge. */
export function FloatingNote({
  value,
  onChange,
  title = 'Notes',
  placeholder = 'Notes for this round…',
  rect,
  onRectChange,
  onClose,
  onEscape,
  autoFocus = true,
  bounds = 'viewport',
  className
}: FloatingNoteProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)

  const measureViewport = (): Viewport => {
    if (bounds === 'parent') {
      const parent = rootRef.current?.offsetParent as HTMLElement | null
      if (parent) return { width: parent.clientWidth, height: parent.clientHeight }
    }
    return windowViewport()
  }

  const [liveRect, setLiveRect] = useState<NoteRect>(() => {
    const vp = windowViewport()
    return rect ? clampNoteRect(rect, vp) : defaultNoteRect(vp)
  })
  const liveRectRef = useRef(liveRect)
  liveRectRef.current = liveRect

  // Measure the container on mount (bounds="parent") and stay on screen when it resizes.
  useLayoutEffect(() => {
    const sync = () => setLiveRect((prev) => clampNoteRect(prev, measureViewport()))
    if (bounds === 'parent') {
      const parent = rootRef.current?.offsetParent as HTMLElement | null
      if (!parent) return
      const vp = { width: parent.clientWidth, height: parent.clientHeight }
      setLiveRect(rect ? clampNoteRect(rect, vp) : defaultNoteRect(vp))
      const observer = new ResizeObserver(sync)
      observer.observe(parent)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [bounds])

  // Reopening puts the caret where you left off: at the end.
  useEffect(() => {
    const el = editorRef.current
    if (!autoFocus || !el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  const cleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanupRef.current?.(), [])

  /** Tracks one pointer gesture: a move when edge is null, otherwise a resize from that edge. */
  const startGesture = (edge: ResizeEdge | null) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    e.stopPropagation()

    const { pointerId, clientX: startX, clientY: startY } = e
    const startRect = liveRectRef.current
    const vp = measureViewport()
    const root = document.documentElement
    let latest = startRect

    root.toggleAttribute(edge ? 'data-resizing' : 'data-grabbing', true)
    if (edge) root.style.cursor = CURSORS[edge]

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      const dx = ev.clientX - startX
      const dy = ev.clientY - startY
      latest = edge ? resizeNoteRect(startRect, edge, dx, dy, vp) : moveNoteRect(startRect, dx, dy, vp)
      setLiveRect(latest)
    }
    const end = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      root.removeAttribute('data-resizing')
      root.removeAttribute('data-grabbing')
      root.style.cursor = ''
      cleanupRef.current = null
      const changed = (['x', 'y', 'width', 'height'] as const).some((k) => latest[k] !== startRect[k])
      if (commit && changed) onRectChange?.(latest)
    }
    const onUp = (ev: PointerEvent) => ev.pointerId === pointerId && end(true)
    const onCancel = (ev: PointerEvent) => ev.pointerId === pointerId && end(false)

    cleanupRef.current = () => end(false)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  const onEditorKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && onEscape && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault()
      onEscape()
    }
  }

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label={title}
      data-slot="floating-note"
      data-floating-note=""
      style={{ left: liveRect.x, top: liveRect.y, width: liveRect.width, height: liveRect.height }}
      className={cn(
        bounds === 'viewport' ? 'fixed' : 'absolute',
        'no-drag z-[45] flex flex-col rounded-lg border bg-popover text-popover-foreground shadow-lg',
        className
      )}
    >
      <div
        data-slot="floating-note-header"
        onPointerDown={startGesture(null)}
        className="flex h-7 shrink-0 cursor-grab items-center pr-1 pl-3 text-muted-foreground select-none active:cursor-grabbing"
      >
        <span className="flex-1 truncate">{title}</span>
        {onClose && (
          <button
            type="button"
            aria-label={`Close ${title.toLowerCase()}`}
            onClick={onClose}
            className="grid size-5 cursor-pointer place-items-center rounded-sm hover:text-foreground [&_svg]:size-3.5"
          >
            <X />
          </button>
        )}
      </div>
      <textarea
        ref={editorRef}
        data-slot="floating-note-editor"
        aria-label={title}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onEditorKeyDown}
        placeholder={placeholder}
        spellCheck={false}
        className="min-h-0 flex-1 resize-none bg-transparent px-3 pb-3 leading-5 outline-none placeholder:text-muted-foreground"
      />
      {HANDLES.map(({ edge, className: handleClass }) => (
        <div
          key={edge}
          data-slot="floating-note-resize"
          data-edge={edge}
          onPointerDown={startGesture(edge)}
          className={cn('absolute', handleClass)}
        />
      ))}
    </div>
  )
}

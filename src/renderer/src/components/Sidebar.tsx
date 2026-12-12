import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Flow, Side } from '@/lib/flows'

interface Props {
  flows: Flow[]
  activeId: string | null
  onSelect: (id: string) => void
  onAdd: (side: Side) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
}

export function Sidebar({ flows, activeId, onSelect, onAdd, onRename, onDelete }: Props) {
  const [editingId, setEditingId] = useState<string | null>(null)

  return (
    <aside className="flex w-56 shrink-0 flex-col border-r bg-sidebar">
      {/* Space for the macOS traffic lights; doubles as a window drag handle. */}
      <div className="drag h-11 shrink-0" />

      <div className="flex-1 space-y-0.5 overflow-y-auto px-2">
        {flows.map((flow, i) => (
          <div
            key={flow.id}
            onClick={() => onSelect(flow.id)}
            onDoubleClick={() => setEditingId(flow.id)}
            className={cn(
              'group flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm',
              flow.id === activeId ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/50'
            )}
          >
            <span
              className={cn('size-2 shrink-0 rounded-full', flow.side === 'aff' ? 'bg-aff' : 'bg-neg')}
            />
            {editingId === flow.id ? (
              <input
                autoFocus
                defaultValue={flow.name}
                className="min-w-0 flex-1 bg-transparent outline-none"
                onBlur={(e) => {
                  onRename(flow.id, e.target.value.trim() || flow.name)
                  setEditingId(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
                }}
              />
            ) : (
              <span className="min-w-0 flex-1 truncate">{flow.name}</span>
            )}
            <button
              className="hidden text-muted-foreground hover:text-foreground group-hover:block"
              onClick={(e) => {
                e.stopPropagation()
                onDelete(flow.id)
              }}
            >
              <X className="size-3.5" />
            </button>
            {i < 9 && (
              <span className="text-xs text-muted-foreground group-hover:hidden">⌘{i + 1}</span>
            )}
          </div>
        ))}
      </div>

      <div className="flex gap-2 p-2">
        <Button variant="outline" size="sm" className="flex-1 text-aff" onClick={() => onAdd('aff')}>
          <Plus /> Aff
        </Button>
        <Button variant="outline" size="sm" className="flex-1 text-neg" onClick={() => onAdd('neg')}>
          <Plus /> Neg
        </Button>
      </div>
    </aside>
  )
}

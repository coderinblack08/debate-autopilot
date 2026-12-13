import { useEffect, useRef } from 'react'
import { Plus, X } from 'lucide-react'
import {
  Button,
  DropdownMenuItem,
  InlineEdit,
  Kbd,
  SideDot,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarItem,
  SidebarItemAction,
  SortableList,
  TabStrip,
  TabStripContent,
  TabStripItem,
  TabStripItemAction,
  Titlebar,
  TitlebarTitle,
  sideText
} from '@autopilot/ui'
import type { Flow, Side } from '@/lib/flows'

interface Props {
  /** A sidebar on the left, or tabs across the top of the window. */
  layout: 'sidebar' | 'tabs'
  /** The open file's name. Double-clicking it asks to rename the file. */
  title: string
  onRenameTitle: () => void
  flows: Flow[]
  activeId: string | null
  onSelect: (id: string) => void
  onAdd: (side: Side) => void
  onRename: (id: string, name: string) => void
  /** The flow whose name is being edited in place, if any. */
  renamingId: string | null
  onRenamingChange: (id: string | null) => void
  onDelete: (id: string) => void
  /** Move a flow from one position to another (drag and drop). */
  onReorder: (from: number, to: number) => void
}

/** The list of flows. Both layouts behave the same: click to open, double-click or Cmd+R to rename. */
export function FlowNav({
  layout,
  title,
  onRenameTitle,
  flows,
  activeId,
  onSelect,
  onAdd,
  onRename,
  renamingId,
  onRenamingChange,
  onDelete,
  onReorder
}: Props) {
  const tabs = layout === 'tabs'
  const Item = tabs ? TabStripItem : SidebarItem
  const ItemAction = tabs ? TabStripItemAction : SidebarItemAction

  // Keep the open flow's tab in view when it changes from elsewhere (Cmd+1-9, the palette).
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId, layout])

  // One flow's tab or row. `lifted` is the copy that follows the pointer while it's dragged.
  const item = (flow: Flow, i: number, lifted = false) => (
    <Item
      key={flow.id}
      lifted={lifted}
      sortId={lifted ? undefined : flow.id}
      // Don't drag while renaming, so selecting text in the input works.
      sortDisabled={renamingId === flow.id}
      active={flow.id === activeId}
      tone={tabs ? flow.side : undefined}
      onClick={() => onSelect(flow.id)}
      onDoubleClick={() => onRenamingChange(flow.id)}
    >
      {/* Tabs mark only the open flow's side, with its underline. */}
      {!tabs && <SideDot side={flow.side} />}
      {renamingId === flow.id ? (
        <InlineEdit
          data-flow-rename
          aria-label={`Rename ${flow.name}`}
          value={flow.name}
          tone={flow.side}
          className="min-w-0 flex-1"
          onCommit={(name) => onRename(flow.id, name)}
          onClose={() => onRenamingChange(null)}
        />
      ) : (
        <span className="min-w-0 flex-1 truncate">{flow.name}</span>
      )}
      <ItemAction
        aria-label={`Delete ${flow.name}`}
        onClick={(e) => {
          e.stopPropagation()
          onDelete(flow.id)
        }}
      >
        <X />
      </ItemAction>
      {/* Tabs leave the Cmd+1-9 hints to the palette; there isn't room for them. */}
      {!tabs && i < 9 && (
        <Kbd variant="ghost" className="group-hover:hidden">
          ⌘{i + 1}
        </Kbd>
      )}
    </Item>
  )

  // Both layouts reorder by drag; the order is the flows' order everywhere (Cmd+1-9, palette).
  const sortable = (axis: 'x' | 'y') => (
    <SortableList
      items={flows.map((f) => f.id)}
      axis={axis}
      onReorder={onReorder}
      overlay={(id) => {
        const i = flows.findIndex((f) => f.id === id)
        return i < 0 ? null : item(flows[i], i, true)
      }}
    >
      {flows.map((flow, i) => item(flow, i))}
    </SortableList>
  )

  const addButtons = (
    <>
      <Button variant="ghost" size="sm" tone="aff" onClick={() => onAdd('aff')}>
        <Plus /> Aff
      </Button>
      <Button variant="ghost" size="sm" tone="neg" onClick={() => onAdd('neg')}>
        <Plus /> Neg
      </Button>
    </>
  )

  if (tabs) {
    const active = flows.find((f) => f.id === activeId)
    // The titlebar clears the traffic lights and holds the add buttons; the tabs get their own row.
    return (
      <>
        <Titlebar className="gap-1 pr-2 pl-(--traffic-lights)">
          <TitlebarTitle onDoubleClick={onRenameTitle}>{title}</TitlebarTitle>
          {active && (
            <>
              <span className="text-muted-foreground">/</span>
              <TitlebarTitle className={sideText(active.side)}>{active.name}</TitlebarTitle>
            </>
          )}
          <span className="flex-1" />
          {addButtons}
        </Titlebar>
        {flows.length > 0 && (
          <TabStrip>
            <TabStripContent
              ref={listRef}
              overflow={(hidden) =>
                hidden.map((i) => (
                  <DropdownMenuItem key={flows[i].id} onSelect={() => onSelect(flows[i].id)}>
                    <SideDot side={flows[i].side} />
                    {flows[i].name}
                  </DropdownMenuItem>
                ))
              }
            >
              {sortable('x')}
            </TabStripContent>
          </TabStrip>
        )}
      </>
    )
  }

  return (
    <Sidebar>
      <SidebarHeader />
      <SidebarGroupLabel className="truncate pt-0" onDoubleClick={onRenameTitle} title={title}>
        {title}
      </SidebarGroupLabel>
      <SidebarContent ref={listRef}>{sortable('y')}</SidebarContent>
      <SidebarFooter>{addButtons}</SidebarFooter>
    </Sidebar>
  )
}

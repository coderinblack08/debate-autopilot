import { useState } from 'react'
import { CircleArrowUp, Download, FileOutput, Moon, Paperclip, Plus, Search, Trash2, X } from 'lucide-react'
import {
  Badge,
  BusyLabel,
  Button,
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  ConfirmDialog,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  Field,
  FloatingNote,
  Highlight,
  InlineEdit,
  Input,
  Kbd,
  SegmentedControl,
  Separator,
  SideDot,
  SideLabel,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarItem,
  SidebarItemAction,
  SortableList,
  Statusbar,
  StatusbarButton,
  TabStrip,
  TabStripContent,
  TabStripItem,
  TabStripItemAction,
  Textarea,
  Toast,
  Titlebar,
  TitlebarTitle,
  ZoomControl,
  cn,
  gridCell,
  gridCellCite,
  gridCellExtending,
  gridCellLinked,
  sideText
} from '@autopilot/ui'
import { Demo, Mono, Page, Props, Section } from '../kit'

export function ButtonPage() {
  return (
    <Page title="Button" lead="Actions. The primary button is inverted (light on dark) and should appear at most once per view.">
      <Section title="Variants">
        <Demo
          code={`
<Button>Start timer</Button>
<Button variant="outline">Export</Button>
<Button variant="secondary">Duplicate</Button>
<Button variant="ghost">Cancel</Button>
<Button variant="destructive">Delete flow</Button>
<Button variant="link">Learn more</Button>`}
        >
          <Button>Start timer</Button>
          <Button variant="outline">Export</Button>
          <Button variant="secondary">Duplicate</Button>
          <Button variant="ghost">Cancel</Button>
          <Button variant="destructive">Delete flow</Button>
          <Button variant="link">Learn more</Button>
        </Demo>
      </Section>
      <Section title="Side tone" note="tone colors the label by side. It's how the sidebar's add buttons say which kind of flow they create.">
        <Demo
          code={`
<Button variant="outline" tone="aff"><Plus /> Aff</Button>
<Button variant="outline" tone="neg"><Plus /> Neg</Button>`}
        >
          <Button variant="outline" tone="aff">
            <Plus /> Aff
          </Button>
          <Button variant="outline" tone="neg">
            <Plus /> Neg
          </Button>
          <Button variant="ghost" tone="aff">
            <Plus /> New aff flow
          </Button>
        </Demo>
      </Section>
      <Section title="Sizes">
        <Demo
          code={`
<Button size="xs">Extra small</Button>
<Button size="sm">Small</Button>
<Button>Default</Button>
<Button size="lg">Large</Button>
<Button size="icon" variant="ghost" aria-label="Search"><Search /></Button>`}
        >
          <Button variant="outline" size="xs">
            Extra small
          </Button>
          <Button variant="outline" size="sm">
            Small
          </Button>
          <Button variant="outline">Default</Button>
          <Button variant="outline" size="lg">
            Large
          </Button>
          <Separator orientation="vertical" className="h-6" />
          <Button variant="ghost" size="icon-xs" aria-label="Close">
            <X />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="Theme">
            <Moon />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Search">
            <Search />
          </Button>
          <Button variant="outline" size="icon-lg" aria-label="Download">
            <Download />
          </Button>
        </Demo>
      </Section>
      <Section title="States">
        <Demo>
          <Button disabled>Disabled</Button>
          <Button variant="outline" disabled>
            Disabled
          </Button>
        </Demo>
      </Section>
      <Section title="Props">
        <Props
          rows={[
            ['variant', "'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'link'", "'default'", ''],
            ['size', "'xs' | 'sm' | 'default' | 'lg' | 'icon' | 'icon-xs' | 'icon-sm' | 'icon-lg'", "'default'", ''],
            ['tone', "'none' | 'aff' | 'neg'", "'none'", 'Side-colored label'],
            ['asChild', 'boolean', 'false', 'Render the child element (e.g. a link) with button styles']
          ]}
        />
      </Section>
    </Page>
  )
}

export function InputPage() {
  return (
    <Page title="Input" lead="Single-line text entry. 32px tall to line up with default buttons.">
      <Section title="Default">
        <Demo
          className="flex-col items-stretch"
          code={`
<Input placeholder="Flow name" />
<Input disabled placeholder="Disabled" />
<Input aria-invalid defaultValue="Bad value" />`}
        >
          <div className="flex max-w-sm flex-col gap-3">
            <Input placeholder="Flow name" />
            <Input disabled placeholder="Disabled" />
            <Input aria-invalid defaultValue="Bad value" />
          </div>
        </Demo>
      </Section>
      <Section title="With a button">
        <Demo
          code={`
<div className="flex gap-2">
  <Input placeholder="Tournament" />
  <Button variant="outline">Save</Button>
</div>`}
        >
          <div className="flex w-full max-w-sm gap-2">
            <Input placeholder="Tournament" />
            <Button variant="outline">Save</Button>
          </div>
        </Demo>
      </Section>
    </Page>
  )
}

export function TextareaPage() {
  return (
    <Page title="Textarea" lead="Multi-line text entry for freeform notes and rules such as flow abbreviations.">
      <Section title="Default">
        <Demo
          className="flex-col items-stretch"
          code={`
<Textarea rows={4} placeholder="pdb = perm do both&#10;condo = conditionality" />
<Textarea disabled placeholder="Disabled" />`}
        >
          <div className="flex max-w-sm flex-col gap-3">
            <Textarea rows={4} placeholder={'pdb = perm do both\ncondo = conditionality'} />
            <Textarea disabled placeholder="Disabled" />
          </div>
        </Demo>
      </Section>
      <Section title="Props">
        <Props
          rows={[
            ['rows', 'number', '—', 'Visible text lines before scrolling'],
            ['placeholder', 'string', '—', 'Muted example shown when empty'],
            ['disabled', 'boolean', 'false', 'Prevents editing']
          ]}
        />
      </Section>
    </Page>
  )
}

export function KbdPage() {
  return (
    <Page
      title="Kbd"
      lead="Keyboard shortcut hints. Use macOS glyphs (⌘ ⌥ ⇧ ⌃ ↵ ⌫) and show the hint wherever the action appears."
    >
      <Section title="Outline" note="Boxed key caps for standalone hints in running text or empty states.">
        <Demo code={`Press <Kbd>⌘K</Kbd> for commands`}>
          <span className="flex items-center gap-1 text-muted-foreground">
            Press <Kbd>⌘K</Kbd> for commands, <Kbd>⌘1</Kbd>–<Kbd>⌘9</Kbd> to switch flows, <Kbd>⇧↵</Kbd> for a line break
          </span>
        </Demo>
      </Section>
      <Section
        title="Ghost"
        note="Bare text for trailing hints inside rows. CommandShortcut and ContextMenuShortcut are ghost Kbds."
      >
        <Demo code={`<Kbd variant="ghost">⌘1</Kbd>`}>
          <div className="flex w-56 items-center justify-between rounded-md bg-accent px-2 py-1">
            Heg Adv <Kbd variant="ghost">⌘1</Kbd>
          </div>
        </Demo>
      </Section>
    </Page>
  )
}

export function SpinnerPage() {
  return (
    <Page
      title="Spinner"
      lead="Work happening in the background, like Claude writing a card's extension. It's the one moving thing in the app, so show it only while waiting on the network."
    >
      <Section
        title="In the statusbar"
        note="Cmd+E on a card tints the source cell subtly (never overlapping its text) and puts the spinner in the statusbar until the extension is copied to the clipboard."
      >
        <Demo
          className="p-0"
          code={`
<Statusbar>
  <BusyLabel className="mr-auto">Extending Dagaev 25…</BusyLabel>
  <ZoomControl value={1} onChange={() => {}} />
</Statusbar>`}
        >
          <div className="w-full">
            <div className="p-4">
              <div className={cn(gridCell, gridCellLinked, gridCellExtending, 'max-w-xs border-t border-l')}>
                <span className={sideText('neg')}>
                  No RCA in the Arctic — Moscow favors unilateral development.
                  {'\n'}
                  <span className={gridCellCite}>Dagaev 25</span>
                </span>
              </div>
            </div>
            <Statusbar>
              <BusyLabel className="mr-auto">Extending Dagaev 25…</BusyLabel>
              <ZoomControl value={1} onChange={() => {}} />
            </Statusbar>
          </div>
        </Demo>
      </Section>
      <Section title="Spinner props">
        <Props rows={[['className', 'string', '', 'Size and position; defaults to 14px in the muted text color']]} />
      </Section>
      <Section
        title="BusyLabel"
        note="A spinner and a one-line status, truncated to fit and announced as a live status. Use it wherever work in progress gets a label: the statusbar while Claude extends a card or matches blocks."
      >
        <Props
          rows={[
            ['children', 'ReactNode', '—', 'What is happening, ending in an ellipsis'],
            ['className', 'string', '', 'Position, e.g. mr-auto to sit at the left of a statusbar']
          ]}
        />
      </Section>
    </Page>
  )
}

export function BadgePage() {
  return (
    <Page title="Badge & side markers" lead="Small labels, plus the dot that marks which side a flow belongs to.">
      <Section title="Badge">
        <Demo
          code={`
<Badge variant="aff">Aff</Badge>
<Badge variant="neg">Neg</Badge>
<Badge>Draft</Badge>
<Badge variant="outline">Policy</Badge>`}
        >
          <Badge variant="aff">Aff</Badge>
          <Badge variant="neg">Neg</Badge>
          <Badge>Draft</Badge>
          <Badge variant="outline">Policy</Badge>
        </Demo>
      </Section>
      <Section title="SideDot" note="Precedes a flow's name anywhere flows are listed: sidebar, palette, menus.">
        <Demo code={`<SideDot side="aff" /> Heg Adv`}>
          <span className="flex items-center gap-2">
            <SideDot side="aff" /> Heg Adv
          </span>
          <span className="flex items-center gap-2">
            <SideDot side="neg" /> Cap K
          </span>
        </Demo>
      </Section>
      <Section title="SideLabel" note="A SideDot and a label together, truncated to fit, for a speech or flow in a button or menu item.">
        <Demo code={`<SideLabel side="neg">2NC</SideLabel>`}>
          <SideLabel side="aff">1AC</SideLabel>
          <SideLabel side="neg">2NC</SideLabel>
        </Demo>
        <Props
          rows={[
            ['side', "'aff' | 'neg'", '—', 'Which side the dot shows'],
            ['children', 'ReactNode', '—', 'The label']
          ]}
        />
      </Section>
      <Section title="sideText" note={<>Returns the text color class for a side, for anything written by that team.</>}>
        <Demo code={`<span className={sideText('neg')}>No war — nukes deter</span>`}>
          <span className={sideText('aff')}>Heg decline inevitable — Brands 24</span>
          <span className={sideText('neg')}>No war — nukes deter</span>
        </Demo>
      </Section>
    </Page>
  )
}

const FLOWS = [
  { side: 'aff', name: 'Heg Adv' },
  { side: 'aff', name: 'Econ Adv' },
  { side: 'neg', name: 'Cap K' },
  { side: 'neg', name: 'States CP' }
] as const

/** Demo state for a reorderable list: items get stable ids, and `move` applies a drop. */
function useOrder<T extends object>(initial: readonly T[]) {
  const [items, setItems] = useState(() => initial.map((item, i) => ({ ...item, id: String(i) })))
  const move = (from: number, to: number) =>
    setItems((list) => {
      const next = [...list]
      next.splice(to, 0, ...next.splice(from, 1))
      return next
    })
  return [items, move] as const
}

export function SidebarPage() {
  const [active, setActive] = useState('0')
  const [flows, move] = useOrder(FLOWS)
  const row = (i: number) => {
    const f = flows[i]
    return (
      <SidebarItem
        key={f.id}
        sortId={f.id}
        active={f.id === active}
        onClick={() => setActive(f.id)}
      >
        <SideDot side={f.side} />
        <span className="min-w-0 flex-1 truncate">{f.name}</span>
        <SidebarItemAction aria-label="Delete">
          <X />
        </SidebarItemAction>
        <Kbd variant="ghost" className="group-hover:hidden">
          ⌘{i + 1}
        </Kbd>
      </SidebarItem>
    )
  }
  return (
    <Page
      title="Sidebar"
      lead="The flow list as a left column, the alternative to the tab strip (switch in the app from the command palette). Its header is titlebar-height so it clears the macOS traffic lights and doubles as a window drag handle."
    >
      <Section title="Example">
        <Demo
          className="p-0"
          code={`
<Sidebar>
  <SidebarHeader />
  <SidebarContent>
    <SidebarItem active>
      <SideDot side="aff" />
      <span className="flex-1 truncate">Heg Adv</span>
      <SidebarItemAction><X /></SidebarItemAction>
      <Kbd variant="ghost" className="group-hover:hidden">⌘1</Kbd>
    </SidebarItem>
  </SidebarContent>
  <SidebarFooter>
    <Button variant="ghost" size="sm" tone="aff"><Plus /> Aff</Button>
  </SidebarFooter>
</Sidebar>`}
        >
          <div className="flex h-72 w-full">
            <Sidebar>
              <SidebarHeader>
                <span className="flex gap-2">
                  {['#ff5f57', '#febc2e', '#28c840'].map((c) => (
                    <span key={c} className="size-3 rounded-full" style={{ background: c }} />
                  ))}
                </span>
              </SidebarHeader>
              <SidebarContent>
                <SortableList
                  items={flows.map((f) => f.id)}
                  axis="y"
                  onReorder={move}
                >
                  {flows.map((_, i) => row(i))}
                </SortableList>
                <SidebarGroupLabel>Group label</SidebarGroupLabel>
                <SidebarItem>
                  <SideDot side="neg" />
                  <span className="flex-1">Politics DA</span>
                </SidebarItem>
              </SidebarContent>
              <SidebarFooter>
                <Button variant="ghost" size="sm" tone="aff">
                  <Plus /> Aff
                </Button>
                <Button variant="ghost" size="sm" tone="neg">
                  <Plus /> Neg
                </Button>
              </SidebarFooter>
            </Sidebar>
            <div className="flex flex-1 items-center justify-center text-muted-foreground">Click a row, or drag one</div>
          </div>
        </Demo>
      </Section>
      <Section title="Parts">
        <Props
          rows={[
            ['Sidebar', 'aside', '', 'Fixed-width column, var(--sidebar-width)'],
            ['SidebarHeader', 'div', '', 'Titlebar-height drag region'],
            ['SidebarContent', 'div', '', 'Scrolling list'],
            ['SidebarGroupLabel', 'div', '', 'Small muted section label'],
            ['SidebarItem', 'div', 'active?, sortId?, sortDisabled?', 'A 28px row; draggable inside a SortableList when it has a sortId'],
            ['SidebarItemAction', 'button', '', 'Icon button shown only while the row is hovered'],
            ['SidebarFooter', 'div', '', 'Bottom actions']
          ]}
        />
      </Section>
    </Page>
  )
}

const MANY_FLOWS = [
  ...FLOWS,
  { side: 'neg', name: 'Politics DA' },
  { side: 'neg', name: 'Framework' },
  { side: 'aff', name: 'Warming Adv' },
  { side: 'neg', name: 'T – Substantial' },
  { side: 'aff', name: 'Theory' },
  { side: 'neg', name: 'Case' }
] as const

export function InlineEditPage() {
  const [names, setNames] = useState({ tab: 'States CP', row: 'Econ Adv' })
  const [editing, setEditing] = useState<'tab' | 'row' | null>(null)
  return (
    <Page
      title="Inline edit"
      lead="Rename something where it sits, like a spreadsheet tab: the label turns into the same text with everything selected, with no box or ring, and sizes to what's typed. In the app, ⌘R renames the open flow."
    >
      <Section
        title="Example"
        note="Double-click a name to rename it. Enter or clicking away commits, Escape cancels, and a blank name keeps the old one. The selection is tinted with the flow's side."
      >
        <Demo
          className="items-start gap-8"
          code={`
<TabStripItem active tone="neg" sortDisabled={editing} onDoubleClick={() => setEditing(true)}>
  {editing ? (
    <InlineEdit
      value={name}
      tone="neg"
      className="min-w-0 flex-1"
      onCommit={setName}
      onClose={() => setEditing(false)}
    />
  ) : (
    <span className="min-w-0 flex-1 truncate">{name}</span>
  )}
  <TabStripItemAction><X /></TabStripItemAction>
</TabStripItem>`}
        >
          <TabStrip className="border-b-0 px-0">
            <TabStripItem active tone="neg" onDoubleClick={() => setEditing('tab')}>
              {editing === 'tab' ? (
                <InlineEdit
                  aria-label="Rename flow"
                  value={names.tab}
                  tone="neg"
                  className="min-w-0 flex-1"
                  onCommit={(tab) => setNames((n) => ({ ...n, tab }))}
                  onClose={() => setEditing(null)}
                />
              ) : (
                <span className="min-w-0 flex-1 truncate">{names.tab}</span>
              )}
              <TabStripItemAction aria-label="Delete">
                <X />
              </TabStripItemAction>
            </TabStripItem>
          </TabStrip>
          <div className="w-(--sidebar-width) rounded-md bg-sidebar p-2">
            <SidebarItem active onDoubleClick={() => setEditing('row')}>
              <SideDot side="aff" />
              {editing === 'row' ? (
                <InlineEdit
                  aria-label="Rename flow"
                  value={names.row}
                  tone="aff"
                  className="min-w-0 flex-1"
                  onCommit={(row) => setNames((n) => ({ ...n, row }))}
                  onClose={() => setEditing(null)}
                />
              ) : (
                <span className="min-w-0 flex-1 truncate">{names.row}</span>
              )}
              <Kbd variant="ghost">⌘1</Kbd>
            </SidebarItem>
          </div>
        </Demo>
      </Section>
      <Section title="Props">
        <Props
          rows={[
            ['value', 'string', '', 'The text to edit; the field opens with all of it selected'],
            ['onCommit', '(value: string) => void', '', 'Called with the trimmed text, only when it changed and isn\u2019t blank'],
            ['onClose', '() => void', '', 'Called once when editing ends, committed or not: unmount the field here'],
            ['tone', "'aff' | 'neg'", '', 'Tints the selection with a side\u2019s color; neutral without it']
          ]}
        />
      </Section>
    </Page>
  )
}

export function TabStripPage() {
  const [active, setActive] = useState('1')
  const [flows, move] = useOrder(MANY_FLOWS)
  const flow = flows.find((f) => f.id === active)!
  const tab = (f: (typeof flows)[number]) => (
    <TabStripItem
      key={f.id}
      sortId={f.id}
      active={f.id === active}
      tone={f.side}
      onClick={() => setActive(f.id)}
    >
      <span className="min-w-0 flex-1 truncate">{f.name}</span>
      <TabStripItemAction aria-label="Delete">
        <X />
      </TabStripItemAction>
    </TabStripItem>
  )
  return (
    <Page
      title="Tab strip"
      lead="The flow list as a row of underline tabs under the titlebar, the app's default layout. The titlebar keeps the open flow's name and the add buttons; the row only lists flows, and the open one is underlined in its side's color."
    >
      <Section
        title="Example"
        note="Narrow enough to overflow: the edge with hidden tabs fades, the mouse wheel scrolls sideways, and “N more” lists every tab that isn't fully visible. Drag a tab to reorder; holding it at an edge scrolls the row."
      >
        <Demo
          className="p-0"
          code={`
<Titlebar className="gap-1 pr-2 pl-(--traffic-lights)">
  <TitlebarTitle className={sideText('aff')}>Econ Adv</TitlebarTitle>
  <span className="flex-1" />
  <Button variant="ghost" size="sm" tone="aff"><Plus /> Aff</Button>
</Titlebar>
<TabStrip>
  <TabStripContent overflow={(hidden) => hidden.map((i) => <DropdownMenuItem key={i}>…</DropdownMenuItem>)}>
    <SortableList items={ids} axis="x" onReorder={move}>
      <TabStripItem sortId="econ" active tone="aff">
        <span className="flex-1 truncate">Econ Adv</span>
        <TabStripItemAction><X /></TabStripItemAction>
      </TabStripItem>
    </SortableList>
  </TabStripContent>
</TabStrip>`}
        >
          <div className="relative flex h-44 w-full max-w-[560px] flex-col border-r">
            <span className="absolute top-3.5 left-3.5 flex gap-2">
              {['#ff5f57', '#febc2e', '#28c840'].map((c) => (
                <span key={c} className="size-3.5 rounded-full" style={{ background: c }} />
              ))}
            </span>
            <Titlebar className="gap-1 pr-2 pl-(--traffic-lights)">
              <TitlebarTitle className={sideText(flow.side)}>{flow.name}</TitlebarTitle>
              <span className="flex-1" />
              <Button variant="ghost" size="sm" tone="aff">
                <Plus /> Aff
              </Button>
              <Button variant="ghost" size="sm" tone="neg">
                <Plus /> Neg
              </Button>
            </Titlebar>
            <TabStrip>
              <TabStripContent
                overflow={(hidden) =>
                  hidden.map((i) => (
                    <DropdownMenuItem key={flows[i].id} onSelect={() => setActive(flows[i].id)}>
                      <SideDot side={flows[i].side} />
                      {flows[i].name}
                    </DropdownMenuItem>
                  ))
                }
              >
                <SortableList
                  items={flows.map((f) => f.id)}
                  axis="x"
                  onReorder={move}
                >
                  {flows.map((f) => tab(f))}
                </SortableList>
              </TabStripContent>
            </TabStrip>
            <div className="flex flex-1 items-center justify-center text-muted-foreground">Click a tab, or drag one</div>
          </div>
        </Demo>
      </Section>
      <Section title="Parts">
        <Props
          rows={[
            ['TabStrip', 'nav', '', 'The row, var(--tab-row) tall, under a Titlebar'],
            ['TabStripContent', 'div', 'overflow?: (hidden: number[]) => ReactNode', 'Scrolling list; fades and shows “N more” when tabs are hidden'],
            ['TabStripItem', 'div', 'active?, tone?, sortId?, sortDisabled?', 'Text tab; the open one gets a 2px underline in its tone; draggable inside a SortableList when it has a sortId'],
            ['TabStripItemAction', 'button', '', 'Close button; always takes its space, visible on the open tab and on hover']
          ]}
        />
      </Section>
    </Page>
  )
}

export function SortablePage() {
  const [flows, move] = useOrder(FLOWS)
  const row = (f: (typeof flows)[number]) => (
    <SidebarItem key={f.id} sortId={f.id}>
      <SideDot side={f.side} />
      <span className="min-w-0 flex-1 truncate">{f.name}</span>
    </SidebarItem>
  )
  return (
    <Page
      title="Sortable"
      lead="Drag-to-reorder for TabStripItem and SidebarItem, working like a browser's tab strip. A drag starts after 4px of movement, so clicks and double-clicks still work. The dragged item stays in the list and follows the pointer exactly; a neighbor slides aside as soon as the dragged item covers half of it, and on drop the item settles into the open slot. Holding it at the list's edge scrolls the list, and Escape cancels. This is the one place the app animates: 120ms slides, and none at all when the system asks for reduced motion."
    >
      <Section
        title="Example"
        note="Wrap the items in a SortableList and give each a sortId. The list renders no DOM, so it fits inside TabStripContent or SidebarContent unchanged."
      >
        <Demo
          code={`
const move = (from: number, to: number) =>
  setFlows((list) => {
    const next = [...list]
    next.splice(to, 0, ...next.splice(from, 1))
    return next
  })

const row = (f: Flow) => (
  <SidebarItem key={f.id} sortId={f.id}>…</SidebarItem>
)

<SortableList items={flows.map((f) => f.id)} axis="y" onReorder={move}>
  {flows.map((f) => row(f))}
</SortableList>`}
        >
          <div className="flex w-56 flex-col gap-px rounded-lg border bg-sidebar p-2">
            <SortableList
              items={flows.map((f) => f.id)}
              axis="y"
              onReorder={move}
            >
              {flows.map((f) => row(f))}
            </SortableList>
          </div>
        </Demo>
      </Section>
      <Section title="SortableList props">
        <Props
          rows={[
            ['items', 'string[]', '', 'The sortIds, in their current order'],
            ['axis', "'x' | 'y'", '', 'Drag direction; the dragged item is locked to it'],
            ['onReorder', '(from, to) => void', '', 'Called once on drop with the old and new index']
          ]}
        />
      </Section>
      <Section title="Item props" note="On TabStripItem and SidebarItem.">
        <Props
          rows={[
            ['sortId', 'string', '', 'Makes the item draggable inside a SortableList'],
            ['sortDisabled', 'boolean', 'false', 'Turns dragging off, e.g. while the item is being renamed']
          ]}
        />
      </Section>
    </Page>
  )
}

export function TitlebarPage() {
  return (
    <Page
      title="Titlebar"
      lead="Top bar of a pane. It drags the window, and buttons, links and inputs inside it are excluded from dragging automatically."
    >
      <Section title="Example">
        <Demo
          className="p-0"
          code={`
<Titlebar>
  <TitlebarTitle className={sideText('aff')}>Heg Adv</TitlebarTitle>
  <Button variant="ghost" size="icon-sm" className="ml-auto"><Search /></Button>
</Titlebar>`}
        >
          <div className="w-full">
            <Titlebar>
              <TitlebarTitle className={sideText('aff')}>Heg Adv</TitlebarTitle>
              <Badge variant="aff">Aff</Badge>
              <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Search">
                <Search />
              </Button>
            </Titlebar>
            <div className="h-16" />
          </div>
        </Demo>
      </Section>
      <Section title="Props">
        <Props rows={[['bordered', 'boolean', 'true', 'Bottom border; turn off over empty states']]} />
      </Section>
    </Page>
  )
}

export function StatusbarPage() {
  const [zoom, setZoom] = useState(1)
  return (
    <Page
      title="Statusbar & zoom"
      lead="Bottom bar of a pane, for view state. The flow grid puts its zoom here, the way a spreadsheet does: zoom scales the grid alone, never the window chrome."
    >
      <Section
        title="Zoom control"
        note="− and + step through the zoom stops (50% to 200%), the same ones ⌘− and ⌘= use. The slider is logarithmic so 100% sits in the middle, and clicking the percentage resets to 100%."
      >
        <Demo
          className="p-0"
          code={`
const [zoom, setZoom] = useState(1)

<Statusbar>
  <ZoomControl value={zoom} onChange={setZoom} />
</Statusbar>`}
        >
          <div className="w-full">
            <div className="flex h-24 items-center justify-center overflow-hidden">
              <span className={sideText('aff')} style={{ zoom }}>
                Heg decline inevitable — Brands 24
              </span>
            </div>
            <Statusbar>
              <ZoomControl value={zoom} onChange={setZoom} />
            </Statusbar>
          </div>
        </Demo>
      </Section>
      <Section
        title="Statusbar button"
        note="Quiet text buttons for a pane's actions, like attaching a blockfile. They take every Button prop, so they also work as a menu trigger with asChild. Set notice to fill one blue when the app is offering something, like an update that's ready."
      >
        <Demo
          className="p-0"
          code={`
<Statusbar>
  <div className="mr-auto flex items-center gap-1">
    <StatusbarButton><Paperclip /> Attach blockfile</StatusbarButton>
    <StatusbarButton><FileOutput /> Export speech</StatusbarButton>
    <StatusbarButton notice><CircleArrowUp /> Update</StatusbarButton>
    <BusyLabel className="pl-1">Matching blocks…</BusyLabel>
  </div>
  <ZoomControl value={1} onChange={() => {}} />
</Statusbar>`}
        >
          <Statusbar className="w-full">
            <div className="mr-auto flex min-w-0 items-center gap-1">
              <StatusbarButton>
                <Paperclip /> Attach blockfile
              </StatusbarButton>
              <StatusbarButton>
                <FileOutput /> Export speech
              </StatusbarButton>
              <StatusbarButton notice>
                <CircleArrowUp /> Update
              </StatusbarButton>
              <BusyLabel className="pl-1">Matching blocks…</BusyLabel>
            </div>
            <ZoomControl value={1} onChange={() => {}} />
          </Statusbar>
        </Demo>
      </Section>
      <Section title="ZoomControl props">
        <Props
          rows={[
            ['value', 'number', '—', 'Current zoom as a scale factor; 1 is 100%'],
            ['onChange', '(zoom: number) => void', '—', 'Called with the new zoom, already clamped to 0.5–2']
          ]}
        />
      </Section>
      <Section
        title="Zoom helpers"
        note="Plain functions for wiring zoom to shortcuts and gestures, so they agree with the control."
      >
        <Props
          rows={[
            ['stepZoom', '(z, dir: 1 | -1) => number', '—', 'Next zoom stop up or down; from between stops, the nearest one that way'],
            ['clampZoom', '(z) => number', '—', 'Clamp to 50–200% and round to a whole percent'],
            ['ZOOM_LEVELS', 'number[]', '—', 'The stops: 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200%']
          ]}
        />
      </Section>
    </Page>
  )
}

export function ContextMenuPage() {
  return (
    <Page title="Context menu" lead="Right-click menus. Every item that has a shortcut shows it.">
      <Section title="Example">
        <Demo
          code={`
<ContextMenu>
  <ContextMenuTrigger>…</ContextMenuTrigger>
  <ContextMenuContent className="w-52">
    <ContextMenuItem>Cut <ContextMenuShortcut>⌘X</ContextMenuShortcut></ContextMenuItem>
    <ContextMenuSeparator />
    <ContextMenuItem variant="destructive">Delete row</ContextMenuItem>
  </ContextMenuContent>
</ContextMenu>`}
        >
          <ContextMenu>
            <ContextMenuTrigger className="flex h-32 w-full items-center justify-center rounded-md border border-dashed text-muted-foreground">
              Right-click here
            </ContextMenuTrigger>
            <ContextMenuContent className="w-52">
              <ContextMenuItem>
                Cut <ContextMenuShortcut>⌘X</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem>
                Copy <ContextMenuShortcut>⌘C</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem>
                Paste <ContextMenuShortcut>⌘V</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem>
                Insert row above <ContextMenuShortcut>⌥⌘=</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem>
                Fill down <ContextMenuShortcut>⌘D</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive">
                <Trash2 /> Delete row <ContextMenuShortcut>⌥⌘-</ContextMenuShortcut>
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        </Demo>
      </Section>
      <Section
        title="Also exported"
        note={
          <>
            <Mono>ContextMenuCheckboxItem</Mono>, <Mono>ContextMenuRadioItem</Mono>, <Mono>ContextMenuLabel</Mono>,{' '}
            <Mono>ContextMenuSub</Mono> with <Mono>ContextMenuSubTrigger</Mono> and <Mono>ContextMenuSubContent</Mono>.
          </>
        }
      >
        {null}
      </Section>
    </Page>
  )
}

export function DropdownMenuPage() {
  return (
    <Page title="Dropdown menu" lead="A menu opened from a button, like the tab strip's “N more”. Same panel and rows as the context menu.">
      <Section title="Example">
        <Demo
          code={`
<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <Button variant="outline">Open</Button>
  </DropdownMenuTrigger>
  <DropdownMenuContent align="start">
    <DropdownMenuLabel>Flows</DropdownMenuLabel>
    <DropdownMenuItem><SideDot side="aff" /> Heg Adv</DropdownMenuItem>
  </DropdownMenuContent>
</DropdownMenu>`}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">Open menu</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              <DropdownMenuLabel>Flows</DropdownMenuLabel>
              {FLOWS.map((f) => (
                <DropdownMenuItem key={f.name}>
                  <SideDot side={f.side} /> {f.name}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem>
                <Plus /> New flow <DropdownMenuShortcut>⌘K</DropdownMenuShortcut>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </Demo>
      </Section>
    </Page>
  )
}

const SEARCH_HITS = [
  { speech: '1AR', side: 'aff', text: 'condo is a voter', ranges: [[0, 5]], flow: 'Hospitality' },
  { speech: '2NR', side: 'neg', text: 'condo is good', ranges: [[0, 5]], flow: 'Hospitality' },
  { speech: '2AR', side: 'aff', text: 'dropped that them reading condo precludes T', ranges: [[25, 30]], flow: 'T' }
] as const

function PaletteBody() {
  return (
    <>
      <CommandInput placeholder="Type a command or search flows…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        <CommandGroup heading="Actions">
          <CommandItem>
            <Plus className="text-aff" /> New aff flow
          </CommandItem>
          <CommandItem>
            <Plus className="text-neg" /> New neg flow
          </CommandItem>
          <CommandItem>
            <Moon /> Switch to light mode
          </CommandItem>
        </CommandGroup>
        <CommandGroup heading="Flows">
          {FLOWS.map((f, i) => (
            <CommandItem key={f.name}>
              <SideDot side={f.side} /> {f.name}
              <CommandShortcut>⌘{i + 1}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </>
  )
}

export function CommandPage() {
  const [open, setOpen] = useState(false)
  return (
    <Page
      title="Command palette"
      lead="⌘K. Pinned near the top of the window so the input stays put while results filter beneath it."
    >
      <Section title="Inline" note="Command works on its own, which is handy for embedding or testing.">
        <div className="overflow-hidden rounded-xl border shadow-lg">
          <Command>
            <PaletteBody />
          </Command>
        </div>
      </Section>
      <Section
        title="Search results"
        note={
          <>
            ⌘P. Pass <Mono>shouldFilter={'{false}'}</Mono> to CommandDialog when you rank items yourself, and mark why
            each matched with Highlight.
          </>
        }
      >
        <div className="overflow-hidden rounded-xl border shadow-lg">
          <Command shouldFilter={false}>
            <CommandInput value="condo" readOnly />
            <CommandList>
              {SEARCH_HITS.map((h) => (
                <CommandItem key={h.speech + h.flow}>
                  <Badge variant={h.side} className="w-9 justify-center">
                    {h.speech}
                  </Badge>
                  <Highlight text={h.text} ranges={h.ranges} className="min-w-0 flex-1" />
                  <span className="shrink-0 text-muted-foreground">{h.flow}</span>
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </div>
        <Demo
          code={`
<Highlight text="condo is a voter" ranges={[[0, 5]]} />`}
        >
          <Highlight text="condo is a voter" ranges={[[0, 5]]} />
        </Demo>
      </Section>
      <Section title="As a dialog">
        <Demo
          code={`
<CommandDialog open={open} onOpenChange={setOpen}>
  <CommandInput placeholder="Type a command or search flows…" />
  <CommandList>
    <CommandGroup heading="Flows">
      <CommandItem><SideDot side="aff" /> Heg Adv <CommandShortcut>⌘1</CommandShortcut></CommandItem>
    </CommandGroup>
  </CommandList>
</CommandDialog>`}
        >
          <Button variant="outline" onClick={() => setOpen(true)}>
            Open palette <Kbd variant="ghost">⌘K</Kbd>
          </Button>
          <CommandDialog open={open} onOpenChange={setOpen}>
            <PaletteBody />
          </CommandDialog>
        </Demo>
      </Section>
    </Page>
  )
}

function ConfirmDemo() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Delete flow…
      </Button>
      <ConfirmDialog
        open={open}
        title="Delete “Cap K”?"
        description="This removes the flow and its undo history."
        confirmLabel="Delete"
        variant="destructive"
        onCancel={() => setOpen(false)}
        onConfirm={() => setOpen(false)}
      />
    </>
  )
}

function RenameDemo() {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('Round 3 vs. Westwood')
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Rename “{name}”…
      </Button>
      <ConfirmDialog
        open={open}
        title="Rename flow"
        confirmLabel="Rename"
        onCancel={() => setOpen(false)}
        onConfirm={(fields) => {
          setName(String(fields.get('name') || name))
          setOpen(false)
        }}
      >
        <Input name="name" defaultValue={name} autoFocus onFocus={(e) => e.currentTarget.select()} />
      </ConfirmDialog>
    </>
  )
}

export function DialogPage() {
  return (
    <Page title="Dialog" lead="Modal confirmation or short forms. Keep them rare; most actions should be undoable instead.">
      <Section
        title="Confirm"
        note="ConfirmDialog covers the common case: a question, Cancel, and one confirm button. Esc, a click outside, and Cancel all call onCancel."
      >
        <Demo
          code={`
<ConfirmDialog
  open={open}
  title="Delete “Cap K”?"
  description="This removes the flow and its undo history."
  confirmLabel="Delete"
  variant="destructive"
  onCancel={() => setOpen(false)}
  onConfirm={deleteFlow}
/>`}
        >
          <ConfirmDemo />
        </Demo>
      </Section>
      <Section
        title="Confirm with a field"
        note="Children go between the text and the buttons. The dialog is a form, so Enter in a field confirms, and onConfirm gets the fields' values by name."
      >
        <Demo
          code={`
<ConfirmDialog
  open={open}
  title="Rename flow"
  confirmLabel="Rename"
  onCancel={() => setOpen(false)}
  onConfirm={(fields) => rename(String(fields.get('name')))}
>
  <Input name="name" defaultValue={name} autoFocus />
</ConfirmDialog>`}
        >
          <RenameDemo />
        </Demo>
      </Section>
      <Section title="ConfirmDialog props">
        <Props
          rows={[
            ['open', 'boolean', '—', 'Whether the dialog is showing'],
            ['title', 'ReactNode', '—', 'The question; long names wrap'],
            ['description', 'ReactNode', '', 'What confirming does'],
            ['children', 'ReactNode', '', 'Fields between the text and the buttons; give each a name'],
            ['confirmLabel', 'ReactNode', '—', 'The confirm button, named for the action ("Delete", not "OK")'],
            ['cancelLabel', 'ReactNode', "'Cancel'", 'The cancel button'],
            ['variant', "'default' | 'destructive'", "'default'", 'destructive for actions that remove something'],
            ['autoFocusConfirm', 'boolean', 'false', 'Focus the confirm button on open, so Enter confirms'],
            ['confirmDisabled', 'boolean', 'false', 'Disable the confirm button'],
            ['onCancel', '() => void', '—', 'Cancel, Esc, or a click outside'],
            ['onConfirm', '(fields: FormData) => void', '—', 'The confirm button or Enter, with the fields’ values'],
            ['onCloseAutoFocus', '(e: Event) => void', '', 'Where focus goes on close; preventDefault to move it yourself']
          ]}
        />
      </Section>
      <Section title="Custom" note="For anything else, compose the parts: Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter and DialogClose.">
        <Demo
          code={`
<Dialog>
  <DialogTrigger asChild><Button variant="outline">Export speech…</Button></DialogTrigger>
  <DialogContent>
    <DialogHeader>
      <DialogTitle>Export speech to .docx</DialogTitle>
      <DialogDescription>Every cell in order, with linked blocks and cards.</DialogDescription>
    </DialogHeader>
    <DialogFooter>
      <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
      <Button>Export</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>`}
        >
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Export speech…</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Export speech to .docx</DialogTitle>
                <DialogDescription>Every cell in order, with linked blocks and cards.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="ghost">Cancel</Button>
                </DialogClose>
                <Button>Export</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </Demo>
      </Section>
    </Page>
  )
}

export function FieldPage() {
  const [scope, setScope] = useState<'all' | 'active'>('all')
  return (
    <Page
      title="Field & segmented control"
      lead="The pieces of a dialog's form: a small label over each control, and a row of buttons for picking one of a few options."
    >
      <Section title="Field" note="Labels a control or a group of them; the label names the group for screen readers.">
        <Demo
          className="flex-col items-stretch"
          code={`
<Field label="Tournament">
  <Input placeholder="Glenbrooks" />
</Field>`}
        >
          <Field label="Tournament" className="max-w-sm">
            <Input placeholder="Glenbrooks" />
          </Field>
        </Demo>
        <Props
          rows={[
            ['label', 'ReactNode', '—', 'Shown above the control in small muted text'],
            ['children', 'ReactNode', '—', 'The control or controls']
          ]}
        />
      </Section>
      <Section
        title="SegmentedControl"
        note="Equal-width buttons with the chosen one pressed. Labels truncate, so a long flow name never pushes the dialog wider."
      >
        <Demo
          className="flex-col items-stretch"
          code={`
const [scope, setScope] = useState<'all' | 'active'>('all')

<Field label="Flows">
  <SegmentedControl
    value={scope}
    onChange={setScope}
    options={[
      { value: 'all', label: 'All flows (4)' },
      { value: 'active', label: 'This flow (Cap K)' }
    ]}
  />
</Field>`}
        >
          <Field label="Flows" className="max-w-sm">
            <SegmentedControl
              value={scope}
              onChange={setScope}
              options={[
                { value: 'all', label: 'All flows (4)' },
                { value: 'active', label: 'This flow (Cap K)' }
              ]}
            />
          </Field>
        </Demo>
        <Props
          rows={[
            ['options', '{ value, label, disabled? }[]', '—', 'The choices, in order'],
            ['value', 'T extends string', '—', 'The chosen option'],
            ['onChange', '(value: T) => void', '—', 'Called with the option pressed'],
            ['size', "'sm' | 'default'", "'sm'", 'Button height: 28px or 32px']
          ]}
        />
      </Section>
    </Page>
  )
}

export function ToastPage() {
  const [message, setMessage] = useState<{ text: string } | null>(null)
  return (
    <Page
      title="Toast"
      lead="A brief line at the bottom of the window for things that finish in the background or happen elsewhere, like an extension reaching the clipboard or a jump CardMirror couldn't make."
    >
      <Section
        title="Default"
        note="It never takes focus or clicks, and leaves on its own. Pass a new object to show it again, even with the same text; the timer restarts."
      >
        <Demo
          code={`
const [message, setMessage] = useState<{ text: string } | null>(null)

<Button onClick={() => setMessage({ text: 'Extension saved to clipboard.' })}>Extend card</Button>
<Toast message={message} onDone={() => setMessage(null)} />`}
        >
          <Button variant="outline" onClick={() => setMessage({ text: 'Extension saved to clipboard.' })}>
            Extend card
          </Button>
          <Toast message={message} onDone={() => setMessage(null)} />
        </Demo>
      </Section>
      <Section title="Props">
        <Props
          rows={[
            ['message', '{ text: ReactNode } | null', '—', 'What to show, or null for nothing'],
            ['onDone', '() => void', '—', 'Called when the time is up; clear message here'],
            ['duration', 'number', '4000', 'How long it stays up, in milliseconds']
          ]}
        />
      </Section>
    </Page>
  )
}

export function FloatingNotePage() {
  const [open, setOpen] = useState(true)
  const [text, setText] = useState('RFD\n- Aff wins framing on magnitude\n- 2AC impact turn on the DA is conceded')

  return (
    <Page
      title="Floating note"
      lead="A plain text panel that floats above the whole window, for round notes or an RFD. Toggled with ⌥⌘N in the app."
    >
      <Section title="Interactive" note="Drag the top strip to move it; pull any edge or corner to resize.">
        <Demo
          className="block p-0"
          code={`
<FloatingNote
  value={notes}
  onChange={setNotes}
  rect={noteRect}
  onRectChange={setNoteRect}
  onEscape={focusGrid}
  onClose={() => setOpen(false)}
/>`}
        >
          <div className="relative h-[320px] w-full overflow-hidden bg-background p-4">
            <Button variant="outline" size="sm" onClick={() => setOpen((o) => !o)}>
              {open ? 'Hide note' : 'Show note'}
            </Button>
            {open && (
              <FloatingNote
                bounds="parent"
                autoFocus={false}
                value={text}
                onChange={setText}
                onClose={() => setOpen(false)}
              />
            )}
          </div>
        </Demo>
      </Section>
      <Section title="Props">
        <Props
          rows={[
            ['value', 'string', '', 'Note text'],
            ['onChange', '(value: string) => void', '', 'Called as the user types'],
            ['title', 'string', "'Notes'", 'Label in the drag strip'],
            ['placeholder', 'string', "'Notes for this round…'", 'Shown when empty'],
            ['rect', 'NoteRect | null', 'null', 'Saved position and size; null starts in the bottom-right corner'],
            ['onRectChange', '(rect: NoteRect) => void', '', 'Called once when a drag or resize finishes'],
            ['onClose', '() => void', '', 'Shows a close button in the drag strip'],
            ['onEscape', '() => void', '', 'Called when Esc is pressed in the editor'],
            ['autoFocus', 'boolean', 'true', 'Focuses the editor on mount with the caret at the end'],
            ['bounds', "'viewport' | 'parent'", "'viewport'", 'Fixed over the window, or contained in its positioned parent']
          ]}
        />
      </Section>
    </Page>
  )
}

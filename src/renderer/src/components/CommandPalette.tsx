import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpToLine,
  BookText,
  Check,
  ChevronsDown,
  ChevronsRight,
  ChevronsUpDown,
  CircleArrowUp,
  ClipboardCopy,
  ExternalLink,
  FileInput,
  FileOutput,
  FilePlus,
  FileUp,
  FolderOpen,
  FolderSearch,
  Hash,
  Highlighter,
  Keyboard,
  KeyRound,
  ListStart,
  Moon,
  PanelLeft,
  PanelTop,
  Paperclip,
  Pencil,
  Plus,
  Rows2,
  Save,
  Search,
  Sparkles,
  StickyNote,
  Sun,
  TextSearch,
  Trash2,
  Unlink,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  SideDot
} from '@autopilot/ui'
import { SPEECHES, speechSide, type Flow, type FlowAttachment, type Side, type Speech } from '@/lib/flows'
import { countFlowsWithSpeech } from '@/lib/blockMatching'
import { formatChord, type Command, type GridCommand, type Keybinds } from '@/lib/keybinds'
import { focusGrid } from '@/lib/focus'
import { useUpdate } from '@/lib/useUpdate'
import type { BlockSpeech } from '../../../shared/blockfile'
import type { BackfillSpeech } from '../../../shared/backfill/types'
import type { GridZoom } from '../../../shared/view'
import type { FileCommand } from '../Root'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The shortcut for each command, shown beside it. */
  keybinds: Keybinds
  flows: Flow[]
  /** Attached `.docx` blockfile on the active flow, if any. */
  attachment?: FlowAttachment
  theme: 'dark' | 'light'
  flowLayout: 'sidebar' | 'tabs'
  showRowNumbers: boolean
  onSelect: (id: string) => void
  onAdd: (side: Side) => void
  /** Rename the open flow; absent when no flow is open. */
  onRename?: () => void
  onToggleTheme: () => void
  onToggleFlowLayout: () => void
  onToggleRowNumbers: () => void
  onZoom: (dir: GridZoom) => void
  onFileCommand: (cmd: FileCommand) => void
  onJumpToSource: () => void
  /** Run a grid command on the current selection. */
  onGridCommand: (command: GridCommand) => void
  onStep: (dir: 1 | -1) => void
  /** The speech being flowed, if one has been picked. */
  speech: Speech | null
  onFlowSpeech: (speech: Speech) => void
  onBackfillSpeech: (speech: BackfillSpeech) => void
  onSearchCells: () => void
  noteOpen: boolean
  onToggleNote: () => void
  onShortcuts: () => void
  onAbbreviations: () => void
  onAttachBlockfile: () => void
  onDetachBlockfile: () => void
  onMatchBlocks: (speech: BlockSpeech) => void
  onPreambleBlocks: () => void
  onExportSpeech: (speech: Speech, scope?: 'active' | 'all') => void
  onExportDialog: () => void
}

export function CommandPalette({
  open,
  onOpenChange,
  keybinds,
  flows,
  attachment,
  theme,
  flowLayout,
  showRowNumbers,
  onSelect,
  onAdd,
  onRename,
  onToggleTheme,
  onToggleFlowLayout,
  onToggleRowNumbers,
  onZoom,
  onFileCommand,
  onJumpToSource,
  onGridCommand,
  onStep,
  speech,
  onFlowSpeech,
  onBackfillSpeech,
  onSearchCells,
  noteOpen,
  onToggleNote,
  onShortcuts,
  onAbbreviations,
  onAttachBlockfile,
  onDetachBlockfile,
  onMatchBlocks,
  onPreambleBlocks,
  onExportSpeech,
  onExportDialog
}: Props) {
  const update = useUpdate()
  const run = (fn: () => void) => () => {
    fn()
    onOpenChange(false)
  }

  /** A command's current shortcut, or nothing if the user left it without one. */
  const keys = (id: Command) => {
    const chord = keybinds[id]
    return chord && <CommandShortcut>{formatChord(chord)}</CommandShortcut>
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      // Return focus to the grid (the element focused before may have unmounted on a flow switch),
      // unless the command opened a flow's name for renaming or another dialog (like renaming the
      // flow file): then that keeps the focus.
      onCloseAutoFocus={(e) => {
        e.preventDefault()
        if (document.activeElement?.closest('[data-flow-rename], [data-floating-note], [role="dialog"]')) return
        focusGrid()
      }}
    >
      {/* Built only while open: the list is long and the app re-renders on every edit. */}
      {open && (
        <>
          <CommandInput placeholder="Type a command or search flows…" />
          <CommandList>
            <CommandEmpty>No results.</CommandEmpty>
            <CommandGroup heading="Blocks">
              <CommandItem
                value="Attach blockfile docx cardmirror file"
                onSelect={run(onAttachBlockfile)}
              >
                <Paperclip /> {attachment ? `Change blockfile (${attachment.name}.docx)…` : 'Attach blockfile (.docx)…'}
              </CommandItem>
              {attachment && (
                <CommandItem value="Detach blockfile remove docx" onSelect={run(onDetachBlockfile)}>
                  <Unlink /> Detach blockfile
                </CommandItem>
              )}
              <CommandItem
                value="Match 2AC answers to blocks 2NC fill blocks"
                onSelect={run(() => onMatchBlocks('2NC'))}
              >
                <Sparkles /> Match 2AC answers to blocks (2NC)
              </CommandItem>
              <CommandItem
                value="Match 2AC answers to blocks 1NR fill blocks"
                onSelect={run(() => onMatchBlocks('1NR'))}
              >
                <Sparkles /> Match 2AC answers to blocks (1NR)
              </CommandItem>
              <CommandItem
                value="Preamble blocks top of flow overview blockfile 2nc 1nr"
                onSelect={run(onPreambleBlocks)}
              >
                <ListStart /> Preamble blocks…
              </CommandItem>
              <CommandItem
                value="Abbreviations flow shorthand dictionary pdb"
                onSelect={run(onAbbreviations)}
              >
                <BookText /> Abbreviations…
              </CommandItem>
            </CommandGroup>
            <CommandGroup heading="Export">
              <CommandItem
                value="Export speech to docx word document"
                onSelect={run(onExportDialog)}
              >
                <FileOutput /> Export speech to .docx…
              </CommandItem>
              {SPEECHES.map((s) => (
                <CommandItem
                  key={`export-${s}`}
                  value={`Export ${s} to docx word speech document`}
                  onSelect={run(() => onExportSpeech(s, 'all'))}
                >
                  <SideDot side={speechSide(s)} /> Export {s} to .docx…
                </CommandItem>
              ))}
              {SPEECHES.filter((s) => countFlowsWithSpeech(flows, s) > 1).map((s) => (
                <CommandItem
                  key={`export-active-${s}`}
                  value={`Export ${s} this flow only to docx word speech document`}
                  onSelect={run(() => onExportSpeech(s, 'active'))}
                >
                  <SideDot side={speechSide(s)} /> Export {s} (this flow only)…
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading="Speech">
              <CommandItem value="Backfill 1NC upload speech docx" onSelect={run(() => onBackfillSpeech('1NC'))}>
                <FileUp className="text-neg" />
                Backfill 1NC…
              </CommandItem>
              {SPEECHES.map((s) => (
                <CommandItem key={s} value={`Flow the ${s}`} onSelect={run(() => onFlowSpeech(s))}>
                  <SideDot side={speechSide(s)} />
                  Flow the {s}
                  {s === speech && <Check className="ml-auto" />}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading="Actions">
              <CommandItem onSelect={run(onSearchCells)}>
                <TextSearch /> Search cells
                {keys('searchCells')}
              </CommandItem>
              <CommandItem keywords={['sticky', 'rfd', 'notes', 'scratchpad']} onSelect={run(onToggleNote)}>
                <StickyNote /> {noteOpen ? 'Hide floating note' : 'Show floating note'}
                {keys('toggleNote')}
              </CommandItem>
              <CommandItem onSelect={run(() => onAdd('aff'))}>
                <Plus className="text-aff" /> New aff flow
              </CommandItem>
              <CommandItem onSelect={run(() => onAdd('neg'))}>
                <Plus className="text-neg" /> New neg flow
              </CommandItem>
              {onRename && (
                <CommandItem onSelect={run(onRename)}>
                  <Pencil /> Rename flow
                  {keys('renameFlow')}
                </CommandItem>
              )}
              <CommandItem onSelect={run(onToggleTheme)}>
                {theme === 'dark' ? <Sun /> : <Moon />}
                {theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              </CommandItem>
              <CommandItem onSelect={run(onToggleFlowLayout)}>
                {flowLayout === 'tabs' ? <PanelLeft /> : <PanelTop />}
                {flowLayout === 'tabs' ? 'Show flows in sidebar' : 'Show flows as tabs'}
              </CommandItem>
              <CommandItem
                keywords={['row numbering', 'row numbers', 'toggle']}
                onSelect={run(onToggleRowNumbers)}
              >
                <Hash />
                {showRowNumbers ? 'Hide row numbers' : 'Show row numbers'}
              </CommandItem>
              <CommandItem onSelect={run(onJumpToSource)}>
                <ExternalLink /> Jump to source in CardMirror
                {keys('jumpToSource')}
              </CommandItem>
              <CommandItem onSelect={run(() => onZoom('in'))}>
                <ZoomIn /> Zoom in
                <CommandShortcut>⌘=</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={run(() => onZoom('out'))}>
                <ZoomOut /> Zoom out
                <CommandShortcut>⌘−</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={run(() => onZoom('reset'))}>
                <Search /> Reset zoom to 100%
                <CommandShortcut>⌘0</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={run(() => onStep(1))}>
                <ArrowRight /> Next flow
                {keys('nextFlow')}
              </CommandItem>
              <CommandItem onSelect={run(() => onStep(-1))}>
                <ArrowLeft /> Previous flow
                {keys('prevFlow')}
              </CommandItem>
              <CommandItem onSelect={run(onShortcuts)}>
                <Keyboard /> Keyboard shortcuts…
                {keys('shortcuts')}
              </CommandItem>
              <CommandItem keywords={['claude', 'ai', 'invite', 'anthropic']} onSelect={run(() => onFileCommand('access'))}>
                <KeyRound /> Access code or API key…
              </CommandItem>
              {update ? (
                <CommandItem keywords={['upgrade', 'version']} onSelect={run(() => onFileCommand('install-update'))}>
                  <CircleArrowUp /> Update to {update}
                </CommandItem>
              ) : (
                <CommandItem keywords={['upgrade', 'version']} onSelect={run(() => onFileCommand('check-updates'))}>
                  <CircleArrowUp /> Check for updates
                </CommandItem>
              )}
            </CommandGroup>
            <CommandGroup heading="Sheet">
              <CommandItem onSelect={run(() => onGridCommand('insertSpace'))}>
                <Rows2 /> Insert 2 rows below
                {keys('insertSpace')}
              </CommandItem>
              <CommandItem onSelect={run(() => onGridCommand('insertRowsAbove'))}>
                <ArrowUpToLine /> Insert row above
                {keys('insertRowsAbove')}
              </CommandItem>
              <CommandItem onSelect={run(() => onGridCommand('insertRowsBelow'))}>
                <ArrowDownToLine /> Insert row below
                {keys('insertRowsBelow')}
              </CommandItem>
              <CommandItem onSelect={run(() => onGridCommand('deleteRows'))}>
                <Trash2 /> Delete selected rows
                {keys('deleteRows')}
              </CommandItem>
              <CommandItem onSelect={run(() => onGridCommand('highlight'))}>
                <Highlighter /> Highlight cells
                {keys('highlight')}
              </CommandItem>
              <CommandItem onSelect={run(() => onGridCommand('extend'))}>
                <ClipboardCopy /> Copy card extension
                {keys('extend')}
              </CommandItem>
              <CommandItem onSelect={run(() => onGridCommand('toggleBlock'))}>
                <ChevronsUpDown /> Expand or collapse block
                {keys('toggleBlock')}
              </CommandItem>
              <CommandItem onSelect={run(() => onGridCommand('fillDown'))}>
                <ChevronsDown /> Fill down
                {keys('fillDown')}
              </CommandItem>
              <CommandItem onSelect={run(() => onGridCommand('fillRight'))}>
                <ChevronsRight /> Fill right
                {keys('fillRight')}
              </CommandItem>
            </CommandGroup>
            <CommandGroup heading="File">
              <CommandItem onSelect={run(() => onFileCommand('new'))}>
                <FilePlus /> New flow file
                <CommandShortcut>⌘N</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={run(() => onFileCommand('open'))}>
                <FolderOpen /> Open flow file…
                <CommandShortcut>⌥⌘O</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={run(() => onFileCommand('import'))}>
                <FileInput /> Import from ebb or Excel…
                <CommandShortcut>⇧⌘O</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={run(() => onFileCommand('rename'))}>
                <Pencil /> Rename flow file…
                <CommandShortcut>⌥⌘R</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={run(() => onFileCommand('save-as'))}>
                <Save /> Save a copy as…
                <CommandShortcut>⇧⌘S</CommandShortcut>
              </CommandItem>
              <CommandItem onSelect={run(() => onFileCommand('reveal'))}>
                <FolderSearch /> Show in Finder
              </CommandItem>
              <CommandItem onSelect={run(() => onFileCommand('close'))}>
                <X /> Close flow file
                <CommandShortcut>⌘W</CommandShortcut>
              </CommandItem>
            </CommandGroup>
            {flows.length > 0 && (
              <CommandGroup heading="Flows">
                {flows.map((flow, i) => (
                  <CommandItem key={flow.id} value={`${flow.name} ${flow.id}`} onSelect={run(() => onSelect(flow.id))}>
                    <SideDot side={flow.side} />
                    {flow.name}
                    {i < 9 && <CommandShortcut>⌘{i + 1}</CommandShortcut>}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </>
      )}
    </CommandDialog>
  )
}

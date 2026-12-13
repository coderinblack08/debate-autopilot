import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { RotateCcw } from 'lucide-react'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Kbd
} from '@autopilot/ui'
import {
  assign,
  checkChord,
  chordOf,
  commandDef,
  COMMANDS,
  formatChord,
  SHORTCUTS,
  type Command,
  type CommandDef,
  type Group,
  type Keybinds,
  type Overrides,
  type Shortcut
} from '@/lib/keybinds'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The shortcut each command has now: the defaults with the user's changes applied. */
  keybinds: Keybinds
  /** Just the user's changes, which is what gets saved. */
  overrides: Overrides
  onChange: (overrides: Overrides) => void
}

/**
 * The cheat sheet: every shortcut in the app, grouped. The ones in a box can be changed
 * by selecting one and pressing the new keys; the rest are listed for reference.
 */
export function ShortcutsDialog({ open, onOpenChange, ...rest }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-0 p-0 sm:max-w-[520px]"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          document.querySelector<HTMLInputElement>('[data-grid-editor]')?.focus()
        }}
      >
        {/* Mounted only while open, so the search and any half-made change start fresh each time. */}
        <Sheet {...rest} />
      </DialogContent>
    </Dialog>
  )
}

const HINT = 'Press the new shortcut. ⌫ removes it, Esc cancels.'

function Sheet({ keybinds, overrides, onChange }: Omit<Props, 'open' | 'onOpenChange'>) {
  const [query, setQuery] = useState('')
  /** The command whose next key press becomes its shortcut. */
  const [recording, setRecording] = useState<Command | null>(null)
  const [message, setMessage] = useState<{ text: string; refused?: boolean } | null>(null)

  /** Give a command a chord if it's allowed, and say what happened. Returns whether it was. */
  const bind = (id: Command, chord: string) => {
    const verdict = checkChord(keybinds, id, chord)
    if (!verdict.ok) {
      setMessage({ text: verdict.reason, refused: true })
      return false
    }
    onChange(assign(overrides, id, chord))
    setMessage(
      verdict.from
        ? { text: `${formatChord(chord)} was “${commandDef(verdict.from).label}”, which now has no shortcut.` }
        : null
    )
    return true
  }

  // While recording, every key press is the answer, so take it before anything else sees it
  // (the dialog's own Esc-to-close included).
  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') return setRecording(null) // moving on cancels
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      const bare = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
      if (bare && e.key === 'Escape') {
        setMessage(null)
        setRecording(null)
      } else if (bare && (e.key === 'Backspace' || e.key === 'Delete')) {
        const def = commandDef(recording)
        if (def.required) return setMessage({ text: `“${def.label}” has to keep a shortcut.`, refused: true })
        onChange(assign(overrides, recording, null))
        setMessage(null)
        setRecording(null)
      } else {
        const chord = chordOf(e)
        if (chord && bind(recording, chord)) setRecording(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, keybinds, overrides])

  /** Up and Down walk the search box and the changeable shortcuts, like rows of a list. */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-stop]')]
    const i = stops.indexOf(document.activeElement as HTMLElement)
    const next = i < 0 ? undefined : stops[i + (e.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    e.preventDefault()
    next.focus()
  }

  const q = query.trim().toLowerCase()
  const groups = new Map<Group, Shortcut[]>()
  for (const s of SHORTCUTS) {
    if (q && !s.label.toLowerCase().includes(q) && !s.group.toLowerCase().includes(q)) continue
    groups.set(s.group, [...(groups.get(s.group) ?? []), s])
  }
  const changed = COMMANDS.some((c) => keybinds[c.id] !== c.key)

  const row = (def: CommandDef) => {
    const chord = keybinds[def.id]
    const active = recording === def.id
    return (
      <div key={def.id} className={cn('flex h-8 items-center gap-1.5 rounded-md pr-1 pl-2', active && 'bg-accent')}>
        <span className="min-w-0 flex-1 truncate">{def.label}</span>
        {chord !== def.key && (
          <Button
            variant="ghost"
            size="icon-xs"
            title={`Reset to ${formatChord(def.key)}`}
            aria-label={`Reset ${def.label} to ${formatChord(def.key)}`}
            className="text-muted-foreground"
            onClick={() => bind(def.id, def.key)}
          >
            <RotateCcw />
          </Button>
        )}
        <Button
          data-stop
          variant="outline"
          size="xs"
          aria-label={`${def.label}: ${chord ? formatChord(chord) : 'no shortcut'}. Change`}
          className={cn('min-w-11 tracking-wider tabular-nums', !chord && !active && 'text-muted-foreground')}
          onClick={() => {
            setMessage(null)
            setRecording(active ? null : def.id)
          }}
          onBlur={() => setRecording((r) => (r === def.id ? null : r))}
        >
          {active ? 'Press keys…' : chord ? formatChord(chord) : 'None'}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-col" onKeyDown={onKeyDown}>
      <DialogHeader className="px-5 pt-5">
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <DialogDescription>Shortcuts in a box can be changed: select one, then press the new keys.</DialogDescription>
      </DialogHeader>
      <div className="px-5 pt-3 pb-2">
        <Input
          data-stop
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search shortcuts…"
          aria-label="Search shortcuts"
          spellCheck={false}
        />
      </div>
      <div className="max-h-[min(420px,55vh)] overflow-y-auto border-y px-3 pb-2">
        {groups.size === 0 && <div className="py-6 text-center text-muted-foreground">No shortcuts match.</div>}
        {[...groups].map(([group, shortcuts]) => (
          <section key={group}>
            <h3 className="px-2 pt-3 pb-1 text-2xs font-semibold text-muted-foreground">{group}</h3>
            {shortcuts.map((s) =>
              s.id ? (
                row(s)
              ) : (
                <div key={s.label} className="flex h-8 items-center gap-2 pr-3 pl-2">
                  <span className="min-w-0 flex-1 truncate">{s.label}</span>
                  {(s.show ?? s.keys).map((chord) => (
                    <Kbd key={chord} variant="ghost">
                      {formatChord(chord)}
                    </Kbd>
                  ))}
                </div>
              )
            )}
          </section>
        ))}
      </div>
      <div className="flex items-center gap-3 px-5 py-3">
        <div role="status" className={cn('min-w-0 flex-1', message?.refused ? 'text-destructive' : 'text-muted-foreground')}>
          {message?.text ?? (recording ? HINT : '')}
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!changed}
          onClick={() => {
            setRecording(null)
            onChange({})
            setMessage({ text: 'Every shortcut is back to its default.' })
          }}
        >
          Reset all to defaults
        </Button>
      </div>
    </div>
  )
}

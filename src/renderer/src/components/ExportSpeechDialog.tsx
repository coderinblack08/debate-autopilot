import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SideDot
} from '@autopilot/ui'
import { buildExportSection, countFlowsWithSpeech } from '@/lib/blockMatching'
import { SPEECHES, speechSide, type Flow, type Speech } from '@/lib/flows'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  flows: Flow[]
  activeId: string | null
  /** Default speech selected when opened (e.g. the speech being flowed or active column). */
  defaultSpeech?: Speech
  onExport: (speech: Speech, scope: 'active' | 'all') => void
}

/** Pick any speech (1AC–2AR) and whether to export all flows (default) or only the active flow into a new `.docx`. */
export function ExportSpeechDialog({ open, onOpenChange, ...rest }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[420px]"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          document.querySelector<HTMLInputElement>('[data-grid-editor]')?.focus()
        }}
      >
        <Picker {...rest} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function Picker({
  flows,
  activeId,
  defaultSpeech,
  onExport,
  onClose
}: Omit<Props, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const active = flows.find((f) => f.id === activeId) ?? null
  const firstWithContent =
    (defaultSpeech && countFlowsWithSpeech(flows, defaultSpeech) > 0 ? defaultSpeech : null) ??
    SPEECHES.find((s) => countFlowsWithSpeech(flows, s) > 0) ??
    '2NC'

  const [speech, setSpeech] = useState<Speech>(firstWithContent)
  const [scope, setScope] = useState<'all' | 'active'>('all')

  const countFor = (s: Speech, targetScope: 'all' | 'active') =>
    targetScope === 'all'
      ? flows.reduce((n, f) => n + buildExportSection(f, s).items.length, 0)
      : active
        ? buildExportSection(active, s).items.length
        : 0

  const allFlowCount = countFlowsWithSpeech(flows, speech)
  const selectedCount = countFor(speech, scope)

  return (
    <>
      <DialogHeader>
        <DialogTitle>Export speech to .docx</DialogTitle>
        <DialogDescription>
          Include every cell in order: plain-text cells as analytics plus linked blocks and cards
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-2xs font-medium text-muted-foreground">Speech</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="w-full justify-between font-normal">
                <span className="flex items-center gap-2">
                  <SideDot side={speechSide(speech)} />
                  <span>{speech}</span>
                </span>
                <span className="flex items-center gap-2 text-muted-foreground">
                  <span className="text-2xs tabular-nums">
                    {selectedCount} {selectedCount === 1 ? 'item' : 'items'}
                  </span>
                  <ChevronDown className="size-3.5 opacity-60" />
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
              {SPEECHES.map((s) => {
                const count = countFor(s, scope)
                return (
                  <DropdownMenuItem key={s} onSelect={() => setSpeech(s)} className="justify-between">
                    <span className="flex items-center gap-2">
                      <SideDot side={speechSide(s)} />
                      <span>{s}</span>
                    </span>
                    <span className="flex items-center gap-2 text-2xs tabular-nums text-muted-foreground">
                      <span>{count > 0 ? count : '—'}</span>
                      <Check className={speech === s ? 'size-3.5 text-foreground' : 'size-3.5 opacity-0'} />
                    </span>
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {flows.length > 1 && active && (
          <div className="flex flex-col gap-1.5">
            <span className="text-2xs font-medium text-muted-foreground">Flows</span>
            <div className="flex gap-1.5">
              <Button
                type="button"
                variant={scope === 'all' ? 'secondary' : 'outline'}
                size="sm"
                className="flex-1"
                onClick={() => setScope('all')}
              >
                All flows ({allFlowCount})
              </Button>
              <Button
                type="button"
                variant={scope === 'active' ? 'secondary' : 'outline'}
                size="sm"
                className="flex-1"
                onClick={() => setScope('active')}
              >
                This flow ({active.name})
              </Button>
            </div>
          </div>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={selectedCount === 0}
          onClick={() => {
            onClose()
            onExport(speech, scope)
          }}
        >
          Export {speech}…
        </Button>
      </DialogFooter>
    </>
  )
}

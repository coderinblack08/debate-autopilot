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
  Field,
  SegmentedControl,
  SideLabel
} from '@autopilot/ui'
import { buildExportSection, countFlowsWithSpeech } from '@/lib/blockMatching'
import { SPEECHES, speechSide, type Flow, type Speech } from '@/lib/flows'
import { returnFocusToGrid } from '@/lib/focus'
import { plural } from '../../../shared/text'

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
        onCloseAutoFocus={returnFocusToGrid}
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
        <Field label="Speech">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="w-full justify-between font-normal">
                <SideLabel side={speechSide(speech)}>{speech}</SideLabel>
                <span className="flex items-center gap-2 text-muted-foreground">
                  <span className="text-2xs tabular-nums">
                    {plural(selectedCount, 'item')}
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
                    <SideLabel side={speechSide(s)}>{s}</SideLabel>
                    <span className="flex items-center gap-2 text-2xs tabular-nums text-muted-foreground">
                      <span>{count > 0 ? count : '—'}</span>
                      <Check className={speech === s ? 'size-3.5 text-foreground' : 'size-3.5 opacity-0'} />
                    </span>
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </Field>

        {flows.length > 1 && active && (
          <Field label="Flows">
            <SegmentedControl
              value={scope}
              onChange={setScope}
              options={[
                { value: 'all', label: `All flows (${allFlowCount})` },
                { value: 'active', label: `This flow (${active.name})` }
              ]}
            />
          </Field>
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
          Export
        </Button>
      </DialogFooter>
    </>
  )
}

import { useState } from 'react'
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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

/** Pick any speech (1AC–2AR) and whether to export the active flow or all flows into a new `.docx`. */
export function ExportSpeechDialog({ open, onOpenChange, ...rest }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[440px]"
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
    (defaultSpeech && flows.some((f) => f.rows.some((r) => !!r[defaultSpeech]?.trim())) ? defaultSpeech : null) ??
    SPEECHES.find((s) => active && buildExportSection(active, s).items.length > 0) ??
    SPEECHES.find((s) => countFlowsWithSpeech(flows, s) > 0) ??
    '2NC'

  const [speech, setSpeech] = useState<Speech>(firstWithContent)
  const [scope, setScope] = useState<'active' | 'all'>('active')

  const activeCount = active ? buildExportSection(active, speech).items.length : 0
  const allFlowCount = countFlowsWithSpeech(flows, speech)
  const allItemCount = flows.reduce((sum, f) => sum + buildExportSection(f, speech).items.length, 0)
  const effectiveScope: 'active' | 'all' = scope === 'active' && activeCount > 0 ? 'active' : allItemCount > 0 ? 'all' : 'active'
  const canExport = effectiveScope === 'active' ? activeCount > 0 : allItemCount > 0

  return (
    <>
      <DialogHeader>
        <DialogTitle>Export speech to Word (.docx)</DialogTitle>
        <DialogDescription>
          Includes every cell in order: plain-text cells as CardMirror analytics plus linked blocks and cards.
        </DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-4 gap-1.5">
        {SPEECHES.map((s) => {
          const count = scope === 'all' ? flows.reduce((n, f) => n + buildExportSection(f, s).items.length, 0) : active ? buildExportSection(active, s).items.length : 0
          const selected = speech === s
          return (
            <button
              key={s}
              type="button"
              onClick={() => setSpeech(s)}
              className={cn(
                'flex items-center justify-between rounded-md border px-2.5 py-1.5 text-ui',
                selected ? 'border-foreground bg-accent font-medium text-foreground' : 'border-input text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                count === 0 && !selected && 'opacity-50'
              )}
            >
              <span className="flex items-center gap-1.5">
                <SideDot side={speechSide(s)} />
                {s}
              </span>
              {count > 0 && <span className="text-2xs tabular-nums text-muted-foreground">{count}</span>}
            </button>
          )
        })}
      </div>

      {flows.length > 1 && active && (
        <div className="flex gap-1.5">
          <Button
            type="button"
            variant={scope === 'active' ? 'secondary' : 'outline'}
            size="sm"
            className="flex-1"
            onClick={() => setScope('active')}
          >
            This flow ({active.name})
          </Button>
          <Button
            type="button"
            variant={scope === 'all' ? 'secondary' : 'outline'}
            size="sm"
            className="flex-1"
            onClick={() => setScope('all')}
          >
            All flows ({allFlowCount})
          </Button>
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={!canExport}
          onClick={() => {
            onClose()
            onExport(speech, effectiveScope)
          }}
        >
          Export {speech}…
        </Button>
      </DialogFooter>
    </>
  )
}

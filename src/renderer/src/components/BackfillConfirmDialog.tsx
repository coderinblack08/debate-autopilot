import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@autopilot/ui'
import type { OverwriteInfo } from '@/lib/backfill'
import type { Speech } from '@/lib/flows'

interface Props {
  /** Flows whose speech column a pending backfill would replace, or null when nothing is pending. */
  overwrites: OverwriteInfo[] | null
  speech: Speech
  onCancel: () => void
  onConfirm: () => void
}

/** "A, B and C" */
const listNames = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

/**
 * Asked only when a backfill would replace cells the user already has in that speech's
 * column. Everything else about a backfill happens without a prompt.
 */
export function BackfillConfirmDialog({ overwrites, speech, onCancel, onConfirm }: Props) {
  const names = overwrites?.map((o) => `“${o.flow.name}”`) ?? []
  return (
    <Dialog open={overwrites !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-sm"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          document.querySelector<HTMLElement>('[data-grid-editor]')?.focus()
        }}
      >
        {overwrites && (
          <>
            <DialogHeader className="min-w-0">
              <DialogTitle className="wrap-break-word">
                Replace the {speech} on {overwrites.length === 1 ? names[0] : `${overwrites.length} flows`}?
              </DialogTitle>
              <DialogDescription>
                {overwrites.length === 1 ? 'It already has' : `${listNames(names)} already have`} {speech} cells.{' '}
                {overwrites.length === 1 ? 'The rest of the flow stays' : 'The rest of each flow stays'} as it is, and ⌘Z
                undoes it.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              <Button type="button" variant="destructive" onClick={onConfirm} autoFocus>
                Replace
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

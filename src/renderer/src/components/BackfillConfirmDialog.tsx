import { ConfirmDialog } from '@autopilot/ui'
import type { OverwriteInfo } from '@/lib/backfill'
import type { Speech } from '@/lib/flows'
import { returnFocusToGrid } from '@/lib/focus'
import { listNames } from '../../../shared/text'

interface Props {
  /** Flows whose speech column a pending backfill would replace, or null when nothing is pending. */
  overwrites: OverwriteInfo[] | null
  speech: Speech
  onCancel: () => void
  onConfirm: () => void
}

/**
 * Asked only when a backfill would replace cells the user already has in that speech's
 * column. Everything else about a backfill happens without a prompt.
 */
export function BackfillConfirmDialog({ overwrites, speech, onCancel, onConfirm }: Props) {
  const names = overwrites?.map((o) => `“${o.flow.name}”`) ?? []
  const one = names.length === 1
  return (
    <ConfirmDialog
      open={overwrites !== null}
      title={`Replace the ${speech} on ${one ? names[0] : `${names.length} flows`}?`}
      description={`${one ? 'It already has' : `${listNames(names)} already have`} ${speech} cells. ${
        one ? 'The rest of the flow stays' : 'The rest of each flow stays'
      } as it is, and ⌘Z undoes it.`}
      confirmLabel="Replace"
      variant="destructive"
      autoFocusConfirm
      onCancel={onCancel}
      onConfirm={onConfirm}
      onCloseAutoFocus={returnFocusToGrid}
    />
  )
}

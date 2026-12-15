import { ConfirmDialog } from '@autopilot/ui'
import type { Flow } from '@/lib/flows'
import { returnFocusToGrid } from '@/lib/focus'

interface Props {
  /** The non-blank flow awaiting confirmation, or null when the dialog is closed. */
  flow: Flow | null
  onCancel: () => void
  onConfirm: () => void
}

/** Confirms deleting a non-blank flow, since deleting a flow can't be undone. */
export function DeleteFlowDialog({ flow, onCancel, onConfirm }: Props) {
  return (
    <ConfirmDialog
      open={flow !== null}
      title={`Delete “${flow?.name}”?`}
      description="This removes the flow and its undo history."
      confirmLabel="Delete"
      variant="destructive"
      onCancel={onCancel}
      onConfirm={onConfirm}
      onCloseAutoFocus={returnFocusToGrid}
    />
  )
}

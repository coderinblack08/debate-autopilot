import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@autopilot/ui'
import type { Flow } from '@/lib/flows'

interface Props {
  /** The non-blank flow awaiting confirmation, or null when the dialog is closed. */
  flow: Flow | null
  onCancel: () => void
  onConfirm: () => void
}

/** Confirms deleting a non-blank flow, since deleting a flow can't be undone. */
export function DeleteFlowDialog({ flow, onCancel, onConfirm }: Props) {
  return (
    <Dialog open={flow !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-sm"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          document.querySelector<HTMLElement>('[data-grid-editor]')?.focus()
        }}
      >
        {flow && (
          <>
            <DialogHeader className="min-w-0">
              <DialogTitle className="wrap-break-word">Delete “{flow.name}”?</DialogTitle>
              <DialogDescription>This removes the flow and its undo history.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              <Button type="button" variant="destructive" onClick={onConfirm}>
                Delete
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

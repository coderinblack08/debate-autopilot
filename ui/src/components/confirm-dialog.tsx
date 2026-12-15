import type { ComponentProps, ReactNode } from 'react'
import { cn } from '../cn'
import { Button } from './button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './dialog'

export interface ConfirmDialogProps {
  open: boolean
  title: ReactNode
  description?: ReactNode
  /** Fields between the text and the buttons, such as an input. Give each a `name` to read it in `onConfirm`. */
  children?: ReactNode
  confirmLabel: ReactNode
  cancelLabel?: ReactNode
  /** `destructive` for actions that remove something. */
  variant?: 'default' | 'destructive'
  /** Focus the confirm button when the dialog opens, so Enter confirms. Otherwise the first field or Cancel gets focus. */
  autoFocusConfirm?: boolean
  confirmDisabled?: boolean
  /** Called on Cancel, Esc, or a click outside. */
  onCancel: () => void
  /** Called on the confirm button or Enter in a field, with the values of the fields in `children`. */
  onConfirm: (fields: FormData) => void
  /** Where focus goes on close; see Radix's `Dialog.Content`. */
  onCloseAutoFocus?: ComponentProps<typeof DialogContent>['onCloseAutoFocus']
  className?: string
}

/**
 * A question with a confirm and a cancel button, optionally with a field or two in between.
 * Built as a form, so Enter in a field confirms.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  variant = 'default',
  autoFocusConfirm,
  confirmDisabled,
  onCancel,
  onConfirm,
  onCloseAutoFocus,
  className
}: ConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent
        data-slot="confirm-dialog"
        showCloseButton={false}
        className={cn('sm:max-w-sm', className)}
        onCloseAutoFocus={onCloseAutoFocus}
        // Without a description, tell Radix there's none rather than leave a dangling reference.
        {...(description ? {} : { 'aria-describedby': undefined })}
      >
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            onConfirm(new FormData(e.currentTarget))
          }}
        >
          <DialogHeader className="min-w-0">
            <DialogTitle className="wrap-break-word">{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onCancel}>
              {cancelLabel}
            </Button>
            <Button type="submit" variant={variant} autoFocus={autoFocusConfirm} disabled={confirmDisabled}>
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

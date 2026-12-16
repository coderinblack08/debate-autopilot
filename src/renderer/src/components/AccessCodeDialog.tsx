import { useState } from 'react'
import { ConfirmDialog, Input } from '@autopilot/ui'
import { returnFocusToGrid } from '@/lib/focus'

interface Props {
  open: boolean
  onClose: () => void
  /** The code was good and is saved. */
  onSaved: (name: string) => void
}

/**
 * Where someone enters the code that lets the app use Claude. Opens by itself the first time
 * an action needs one, and from ⌘K or the app menu.
 */
export function AccessCodeDialog({ open, onClose, onSaved }: Props) {
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    setError(null)
    onClose()
  }

  const save = async (code: string) => {
    if (checking) return
    setChecking(true)
    setError(null)
    const result = await window.api.saveAccessCode(code)
    setChecking(false)
    if (!result.ok) return setError(result.error.message)
    close()
    onSaved(result.data.name)
  }

  return (
    <ConfirmDialog
      open={open}
      title="Access code"
      description={error ?? 'Extending cards and matching blocks use Claude, which needs the code you were given.'}
      confirmLabel="Save"
      confirmDisabled={checking}
      onCancel={close}
      onConfirm={(fields) => void save(String(fields.get('code') ?? ''))}
      onCloseAutoFocus={returnFocusToGrid}
    >
      <Input
        name="code"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        aria-label="Access code"
        aria-invalid={!!error}
        placeholder="xxxx-xxxx-xxxx-xxxx"
      />
    </ConfirmDialog>
  )
}

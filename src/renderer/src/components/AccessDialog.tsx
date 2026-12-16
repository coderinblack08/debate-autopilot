import { useState } from 'react'
import { ConfirmDialog, Input } from '@autopilot/ui'
import { returnFocusToGrid } from '@/lib/focus'
import type { SavedAccess } from '../../../shared/ai'

interface Props {
  open: boolean
  /** The app is asking by itself on opening, rather than because something needs Claude. */
  atLaunch: boolean
  onCancel: () => void
  /** What was entered is good and is saved. */
  onSaved: (saved: SavedAccess) => void
}

/**
 * Where someone enters what lets the app use Claude: the access code they were given, or their
 * own Anthropic API key. One field takes either, since a key is recognizable. Opens at launch
 * until there's one or the user passes, when an action needs one, and from ⌘K or the app menu.
 */
export function AccessDialog({ open, atLaunch, onCancel, onSaved }: Props) {
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (text: string) => {
    if (checking) return
    setChecking(true)
    setError(null)
    const result = await window.api.saveAccess(text)
    setChecking(false)
    if (!result.ok) return setError(result.error.message)
    onSaved(result.data)
  }

  return (
    <ConfirmDialog
      open={open}
      title="Access code or API key"
      description={
        error ??
        'Extending cards and matching blocks use Claude. Paste the access code you were given, or your own Anthropic API key.'
      }
      confirmLabel="Save"
      cancelLabel={atLaunch ? 'Not now' : undefined}
      confirmDisabled={checking}
      onCancel={() => {
        setError(null)
        onCancel()
      }}
      onConfirm={(fields) => void save(String(fields.get('access') ?? ''))}
      onCloseAutoFocus={returnFocusToGrid}
    >
      <Input
        name="access"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        aria-label="Access code or API key"
        aria-invalid={!!error}
        placeholder="xxxx-xxxx-xxxx-xxxx or sk-ant-…"
      />
    </ConfirmDialog>
  )
}

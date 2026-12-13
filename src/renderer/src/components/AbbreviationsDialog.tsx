import { useState, type KeyboardEvent } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Kbd,
  Textarea
} from '@autopilot/ui'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: string
  onSave: (value: string) => void
}

const PLACEHOLDER = `pdb = perm do both
condo = conditionality
wm = we meet
ci = counter-interpretation
ut = uniqueness overwhelms the link`

/**
 * Natural-language shorthand dictionary (opened from ⌘K → Abbreviations). Passed to Claude
 * when matching 2AC flow cells to Level 3 blocks in an attached blockfile.
 */
export function AbbreviationsDialog({ open, onOpenChange, value, onSave }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[480px]"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          document.querySelector<HTMLInputElement>('[data-grid-editor]')?.focus()
        }}
      >
        <Editor initial={value} onCancel={() => onOpenChange(false)} onSave={(next) => { onSave(next); onOpenChange(false) }} />
      </DialogContent>
    </Dialog>
  )
}

function Editor({
  initial,
  onCancel,
  onSave
}: {
  initial: string
  onCancel: () => void
  onSave: (value: string) => void
}) {
  const [draft, setDraft] = useState(initial)

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      onSave(draft)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Flow abbreviations</DialogTitle>
        <DialogDescription>
          Write shorthand in plain language so Claude understands your flow when matching 2AC answers to blocks.
        </DialogDescription>
      </DialogHeader>
      <Textarea
        autoFocus
        rows={8}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={PLACEHOLDER}
        aria-label="Flow abbreviations"
        spellCheck={false}
      />
      <DialogFooter className="items-center">
        <span className="mr-auto text-2xs text-muted-foreground">
          <Kbd variant="ghost">⌘↵</Kbd> to save
        </span>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" onClick={() => onSave(draft)}>
          Save
        </Button>
      </DialogFooter>
    </>
  )
}

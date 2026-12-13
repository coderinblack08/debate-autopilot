import { ChevronDown, FileOutput, Paperclip, Sparkles, Unlink } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner
} from '@autopilot/ui'
import type { BlockSpeech } from '../../../shared/blockfile'
import type { FlowAttachment } from '@/lib/flows'

interface Props {
  attachment?: FlowAttachment
  matching: boolean
  onAttach: () => void
  onDetach: () => void
  onMatch: (speech: BlockSpeech) => void
  onExportDialog: () => void
}

const triggerClass =
  'flex h-5 max-w-[240px] cursor-pointer items-center gap-1 rounded-sm px-1.5 text-2xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'

/** Left side of the flow statusbar: shows the attached `.docx` blockfile and quick block/export actions. */
export function BlockfileStatus({ attachment, matching, onAttach, onDetach, onMatch, onExportDialog }: Props) {
  return (
    <div data-statusbar-action className="flex min-w-0 items-center gap-1.5">
      {attachment ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={triggerClass} title={`${attachment.name}.docx`}>
              <Paperclip className="size-3 shrink-0" />
              <span className="truncate">{attachment.name}.docx</span>
              <ChevronDown className="size-3 shrink-0 opacity-60" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <DropdownMenuItem disabled={matching} onSelect={() => onMatch('2NC')}>
              <Sparkles /> Match 2AC to 2NC blocks
            </DropdownMenuItem>
            <DropdownMenuItem disabled={matching} onSelect={() => onMatch('1NR')}>
              <Sparkles /> Match 2AC to 1NR blocks
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onExportDialog}>
              <FileOutput /> Export speech to .docx…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onAttach}>
              <Paperclip /> Change blockfile…
            </DropdownMenuItem>
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDetach}>
              <Unlink className="text-destructive" /> Detach blockfile
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <>
          <button type="button" className={triggerClass} onClick={onAttach}>
            <Paperclip className="size-3 shrink-0" />
            <span>Attach blockfile…</span>
          </button>
          <button type="button" className={triggerClass} onClick={onExportDialog}>
            <FileOutput className="size-3 shrink-0" />
            <span>Export speech…</span>
          </button>
        </>
      )}
      {matching && (
        <span className="flex items-center gap-1 text-2xs text-muted-foreground">
          <Spinner className="size-3" />
          Matching blocks…
        </span>
      )}
    </div>
  )
}

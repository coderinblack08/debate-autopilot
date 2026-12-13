import { ChevronDown, FileOutput, Paperclip, Sparkles, Unlink } from 'lucide-react'
import {
  Button,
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

const footerButtonClass = 'font-normal text-muted-foreground hover:text-foreground'

/** Left side of the flow statusbar: shows the attached `.docx` blockfile and quick block/export actions. */
export function BlockfileStatus({ attachment, matching, onAttach, onDetach, onMatch, onExportDialog }: Props) {
  return (
    <div data-statusbar-action className="flex min-w-0 items-center gap-1">
      {attachment ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              className={`${footerButtonClass} max-w-[280px]`}
              title={`${attachment.name}.docx`}
            >
              <Paperclip />
              <span className="truncate">{attachment.name}.docx</span>
              <ChevronDown className="size-3.5 opacity-60" />
            </Button>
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
              <FileOutput /> Export speech to .docx
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onAttach}>
              <Paperclip /> Change blockfile
            </DropdownMenuItem>
            <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDetach}>
              <Unlink className="text-destructive" /> Detach blockfile
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <>
          <Button type="button" variant="ghost" className={footerButtonClass} onClick={onAttach}>
            <Paperclip />
            Attach blockfile
          </Button>
          <Button type="button" variant="ghost" className={footerButtonClass} onClick={onExportDialog}>
            <FileOutput />
            Export speech
          </Button>
        </>
      )}
      {matching && (
        <span className="flex items-center gap-1.5 pl-1 text-ui text-muted-foreground">
          <Spinner className="size-3.5" />
          Matching blocks…
        </span>
      )}
    </div>
  )
}

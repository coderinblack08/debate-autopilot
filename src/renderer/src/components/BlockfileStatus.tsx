import { ChevronDown, FileOutput, Paperclip, Sparkles, Unlink } from 'lucide-react'
import {
  BusyLabel,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  StatusbarButton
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

/** Left side of the flow statusbar: shows the attached `.docx` blockfile and quick block/export actions. */
export function BlockfileStatus({ attachment, matching, onAttach, onDetach, onMatch, onExportDialog }: Props) {
  return (
    <div data-statusbar-action className="flex min-w-0 items-center gap-1">
      {attachment ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <StatusbarButton className="max-w-[280px]" title={`${attachment.name}.docx`}>
              <Paperclip />
              <span className="truncate">{attachment.name}.docx</span>
              <ChevronDown className="size-3.5 opacity-60" />
            </StatusbarButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <DropdownMenuItem disabled={matching} onSelect={() => onMatch('2NC')}>
              <Sparkles /> Match 2AC to 2NC blocks
            </DropdownMenuItem>
            <DropdownMenuItem disabled={matching} onSelect={() => onMatch('1NR')}>
              <Sparkles /> Match 2AC to 1NR blocks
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
        <StatusbarButton onClick={onAttach}>
          <Paperclip />
          Attach blockfile
        </StatusbarButton>
      )}
      <StatusbarButton onClick={onExportDialog}>
        <FileOutput />
        Export speech
      </StatusbarButton>
      {matching && <BusyLabel className="pl-1">Matching blocks…</BusyLabel>}
    </div>
  )
}

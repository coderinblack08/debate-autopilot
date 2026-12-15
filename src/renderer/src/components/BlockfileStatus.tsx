import { ChevronDown, FileOutput, ListStart, Paperclip, Sparkles, Unlink } from 'lucide-react'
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
  preambleCount: number
  matching: boolean
  onAttach: () => void
  onDetach: () => void
  onMatch: (speech: BlockSpeech) => void
  onPreamble: () => void
  onExportDialog: () => void
}

/** Left side of the flow statusbar: shows the attached `.docx` blockfile and quick block/export actions. */
export function BlockfileStatus({
  attachment,
  preambleCount,
  matching,
  onAttach,
  onDetach,
  onMatch,
  onPreamble,
  onExportDialog
}: Props) {
  return (
    <div data-statusbar-action className="flex min-w-0 items-center gap-1">
      {attachment ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <StatusbarButton className="min-w-0 shrink max-w-[380px]" title={`${attachment.name}.docx`}>
              <Paperclip />
              <span className="truncate">{attachment.name}.docx</span>
              <ChevronDown className="size-3.5 opacity-60" />
            </StatusbarButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            className="min-w-[max(16rem,var(--radix-dropdown-menu-trigger-width))]"
          >
            <DropdownMenuItem disabled={matching} onSelect={() => onMatch('2NC')}>
              <Sparkles /> Match 2AC to 2NC blocks
            </DropdownMenuItem>
            <DropdownMenuItem disabled={matching} onSelect={() => onMatch('1NR')}>
              <Sparkles /> Match 2AC to 1NR blocks
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onPreamble}>
              <ListStart /> Preamble blocks
              {preambleCount > 0 && (
                <span className="ml-auto text-2xs tabular-nums text-muted-foreground">{preambleCount}</span>
              )}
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

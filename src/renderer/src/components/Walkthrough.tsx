import { X } from 'lucide-react'
import { Button, Checklist, ChecklistItem, Kbd, Sidebar, SidebarGroupLabel, SidebarHeader } from '@autopilot/ui'
import { formatChord, type Keybinds } from '@/lib/keybinds'
import type { Walkthrough as Tour } from '@/lib/useWalkthrough'
import { BACK_CHORD, CHAPTERS, chordFor, NEXT_CHORD, type KeyRef } from '@/lib/walkthrough'

/** Put on the element around the app while the walkthrough is open, to leave room for its panel. */
export const walkthroughDock = 'h-full pr-[300px]'

interface Props {
  tour: Tour
  /** The user's shortcuts, so a line shows the key they'd actually press. */
  keybinds: Keybinds
  onEnd: () => void
}

/**
 * The walkthrough's panel, docked down the right edge of the window: the open chapter, its
 * tasks (ticked as the user does them), and the keys worth knowing that aren't tasks.
 */
export function Walkthrough({ tour, keybinds, onEnd }: Props) {
  const { chapter, done, index, last } = tour
  const complete = done.every(Boolean)

  const keys = (refs: KeyRef[] | undefined) =>
    refs?.flatMap((ref) => {
      const chord = chordFor(ref, keybinds)
      return chord ? [<Kbd key={ref}>{formatChord(chord)}</Kbd>] : []
    })

  return (
    <Sidebar
      aria-label="Walkthrough"
      className="fixed inset-y-0 right-0 z-40 w-[300px] border-r-0 border-l"
      // A click here is never meant to take the cursor out of the grid, or end an edit.
      onMouseDown={(e) => e.preventDefault()}
    >
      <SidebarHeader className="gap-2 pr-2 pl-4 text-2xs text-muted-foreground">
        <span className="font-semibold">Walkthrough</span>
        <span className="flex-1 tabular-nums">
          {index + 1} of {CHAPTERS.length}
        </span>
        <Button variant="ghost" size="icon-xs" aria-label="End walkthrough" title="End walkthrough" onClick={onEnd}>
          <X />
        </Button>
      </SidebarHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <h2 className="font-semibold">{chapter.title}</h2>
        <p className="mt-1 leading-[18px] text-muted-foreground">{chapter.intro}</p>
        {chapter.tasks.length > 0 && (
          <Checklist className="mt-3">
            {chapter.tasks.map((task, i) => (
              <ChecklistItem key={task.text} done={done[i]} hint={keys(task.keys)}>
                {task.text}
              </ChecklistItem>
            ))}
          </Checklist>
        )}
        {chapter.more && (
          <>
            {chapter.tasks.length > 0 && <SidebarGroupLabel className="px-0 pt-4">Also</SidebarGroupLabel>}
            <Checklist className={chapter.tasks.length > 0 ? undefined : 'mt-3'}>
              {chapter.more.map((line) => (
                <ChecklistItem key={line.text} hint={keys(line.keys)}>
                  {line.text}
                </ChecklistItem>
              ))}
            </Checklist>
          </>
        )}
      </div>
      <div className="flex gap-1 p-2">
        <Button variant="ghost" size="sm" disabled={index === 0} onClick={tour.back}>
          Back
          <Kbd variant="ghost">{formatChord(BACK_CHORD)}</Kbd>
        </Button>
        <span className="flex-1" />
        {/* Solid once the chapter's tasks are done, as the thing to press next. */}
        <Button variant={complete ? 'default' : 'ghost'} size="sm" onClick={tour.next}>
          {last ? 'Finish' : 'Next'}
          <Kbd variant="ghost" className={complete ? 'text-current opacity-60' : undefined}>
            {formatChord(NEXT_CHORD)}
          </Kbd>
        </Button>
      </div>
    </Sidebar>
  )
}

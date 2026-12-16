import { CircleArrowUp } from 'lucide-react'
import { Button } from '@autopilot/ui'
import { useUpdate } from '@/lib/useUpdate'

interface Props {
  /** The sidebar's footer, or the statusbar when the flows are tabs and there's no sidebar. */
  place: 'sidebar' | 'statusbar'
  onInstall: () => void
}

/** Restarts into a new version. Only there once one is downloaded and ready. */
export function UpdateButton({ place, onInstall }: Props) {
  const version = useUpdate()
  if (!version) return null
  const statusbar = place === 'statusbar'
  return (
    <Button
      type="button"
      variant="notice"
      size={statusbar ? 'default' : 'sm'}
      data-statusbar-action={statusbar || undefined}
      className={statusbar ? 'font-normal' : 'ml-auto'}
      title={`Restart into version ${version}`}
      onClick={onInstall}
    >
      <CircleArrowUp />
      Update
    </Button>
  )
}

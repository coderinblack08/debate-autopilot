import { CircleArrowUp } from 'lucide-react'
import { StatusbarButton } from '@autopilot/ui'
import { useUpdate } from '@/lib/useUpdate'

/** Statusbar button that restarts into a new version. Only there once one is downloaded and ready. */
export function UpdateButton({ onInstall }: { onInstall: () => void }) {
  const version = useUpdate()
  if (!version) return null
  return (
    <StatusbarButton data-statusbar-action notice title={`Restart into version ${version}`} onClick={onInstall}>
      <CircleArrowUp />
      Update
    </StatusbarButton>
  )
}

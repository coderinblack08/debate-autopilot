import { useEffect, useRef, useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input
} from '@autopilot/ui'
import App from './App'
import { Notice } from '@/components/Notice'
import { StartScreen } from '@/components/StartScreen'
import { walkthroughDock } from '@/components/Walkthrough'
import { clearLegacyFlows, legacyFlows, usePrefs } from '@/lib/store'
import { PRACTICE_NAME, practiceRound } from '@/lib/walkthrough'
import type { DocResult, FlowDocument, MenuCommand, OpenDocument, RecentDocument } from '../../shared/document'

export type FileCommand = MenuCommand

/**
 * Commit an in-progress cell edit and let its autosave go out. Blurring commits the edit;
 * React renders it and App sends the content within the same task, so by the next task the
 * update is queued ahead of whatever file command follows. Without this, switching files
 * mid-edit could write the old flow's last edit into the new file.
 */
async function commitEdits() {
  ;(document.activeElement as HTMLElement | null)?.blur()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

// Module-level so StrictMode's double-run of effects can't migrate twice.
let migration: Promise<void> | null = null

/**
 * Sheets from before flow files lived in localStorage. Move them into a file in the
 * default folder, where they show up as a recent flow, and only then forget them.
 */
function migrateLegacyFlows(): Promise<void> {
  migration ??= (async () => {
    const legacy = legacyFlows()
    if (!legacy) return
    const result = await window.api.doc.import(
      { sheets: legacy.flows, activeSheet: legacy.activeId },
      'Imported flows'
    )
    if (result.ok) {
      clearLegacyFlows()
      await window.api.doc.close()
    }
  })()
  return migration
}

/** Which flow file is open, if any, and the file commands around it. */
export default function Root() {
  const [prefs, setPrefs] = usePrefs() // also applies the theme on the start screen
  const [file, setFile] = useState<(OpenDocument & { session: number }) | null>(null)
  const [recents, setRecents] = useState<RecentDocument[]>([])
  const [notice, setNotice] = useState<{ text: string } | null>(null)
  const [renaming, setRenaming] = useState(false)
  // The walkthrough's panel is showing. Its practice round has no path until it's saved as a copy.
  const [tour, setTour] = useState(false)
  // Latest content of the open flow, for Save As.
  const latest = useRef<FlowDocument | null>(null)
  const session = useRef(0)

  const refreshRecents = () => window.api.doc.recents().then(setRecents)

  const show = (result: DocResult<OpenDocument | null>) => {
    if (!result.ok) {
      setNotice({ text: result.error })
      refreshRecents()
      return
    }
    if (!result.value) return
    latest.current = result.value.doc
    setFile({ ...result.value, session: ++session.current })
    setTour(false)
  }

  /** Open the walkthrough on a fresh practice round, which lives only in this window. */
  const startTour = async () => {
    await window.api.doc.close()
    const doc = practiceRound()
    latest.current = doc
    setFile({ path: '', name: PRACTICE_NAME, doc, session: ++session.current })
    setTour(true)
    setPrefs((p) => (p.walkthroughSeen ? p : { ...p, walkthroughSeen: true }))
  }

  const close = async () => {
    await window.api.doc.close()
    setFile(null)
    setTour(false)
    latest.current = null
    refreshRecents()
  }

  const run = async (cmd: FileCommand) => {
    if (file) await commitEdits()
    if (cmd === 'new') return show(await window.api.doc.create())
    if (cmd === 'open') return show(await window.api.doc.openDialog())
    if (cmd === 'import') return show(await window.api.doc.importDialog())
    if (cmd === 'walkthrough') return startTour()
    if (!file) {
      // With no flow open, Cmd+W closes the window like any other app.
      if (cmd === 'close') window.close()
      return
    }
    if (cmd === 'close') {
      await close()
    } else if (!file.path && (cmd === 'rename' || cmd === 'reveal')) {
      setNotice({ text: "The practice round isn't a file. Save a copy to keep it." })
    } else if (cmd === 'rename') {
      setRenaming(true)
    } else if (cmd === 'reveal') {
      window.api.doc.reveal()
    } else if (cmd === 'save-as' && latest.current) {
      const result = await window.api.doc.saveAs(latest.current)
      if (!result.ok) setNotice({ text: result.error })
      else if (result.value) setFile((f) => f && { ...f, ...result.value })
    }
  }

  const openPath = async (path: string) => {
    if (file) await commitEdits()
    show(await window.api.doc.open(path))
  }

  const rename = async (name: string) => {
    setRenaming(false)
    const result = await window.api.doc.rename(name)
    if (!result.ok) setNotice({ text: result.error })
    else setFile((f) => f && { ...f, ...result.value })
  }

  // Subscribe once, but always run the latest handlers.
  const handlers = useRef({ run, openPath })
  handlers.current = { run, openPath }
  useEffect(() => {
    migrateLegacyFlows().then(refreshRecents)
    window.api.doc.takeQueued().then((paths) => {
      const last = paths.at(-1)
      if (last) handlers.current.openPath(last)
    })
    const offMenu = window.api.doc.onMenuCommand((cmd) => handlers.current.run(cmd))
    const offOpen = window.api.doc.onOpenRequest((path) => handlers.current.openPath(path))
    return () => {
      offMenu()
      offOpen()
    }
  }, [])

  return (
    <>
      {file ? (
        <div className={tour ? walkthroughDock : 'h-full'}>
          <App
            key={file.session}
            name={file.name}
            initial={file.doc}
            onChange={(doc) => {
              latest.current = doc
              if (file.path) window.api.doc.update(doc)
            }}
            onFileCommand={run}
            onEndWalkthrough={tour ? close : undefined}
          />
        </div>
      ) : (
        <StartScreen
          recents={recents}
          onNew={() => run('new')}
          onOpen={() => run('open')}
          onImport={() => run('import')}
          onWalkthrough={() => run('walkthrough')}
          suggestWalkthrough={!prefs.walkthroughSeen}
          onOpenRecent={openPath}
          onRemoveRecent={(path) => {
            setRecents((list) => list.filter((r) => r.path !== path))
            window.api.doc.removeRecent(path)
          }}
        />
      )}
      {file && <RenameDialog open={renaming} name={file.name} onCancel={() => setRenaming(false)} onRename={rename} />}
      <Notice notice={notice} onDone={() => setNotice(null)} />
    </>
  )
}

function RenameDialog({
  open,
  name,
  onCancel,
  onRename
}: {
  open: boolean
  name: string
  onCancel: () => void
  onRename: (name: string) => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-sm"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          document.querySelector<HTMLInputElement>('[data-grid-editor]')?.focus()
        }}
      >
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            const value = new FormData(e.currentTarget).get('name')
            onRename(typeof value === 'string' ? value : name)
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename flow</DialogTitle>
          </DialogHeader>
          <Input name="name" defaultValue={name} autoFocus onFocus={(e) => e.currentTarget.select()} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit">Rename</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

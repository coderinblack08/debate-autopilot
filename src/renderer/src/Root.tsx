import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog, Input, Toast } from '@autopilot/ui'
import App from './App'
import { AccessDialog } from '@/components/AccessDialog'
import { StartScreen } from '@/components/StartScreen'
import { clearLegacyFlows, legacyFlows, usePrefs } from '@/lib/store'
import {
  documentSerializer,
  type DocResult,
  type FlowDocument,
  type MenuCommand,
  type OpenDocument,
  type RecentDocument
} from '../../shared/document'
import { checkMessage } from '../../shared/update'
import { returnFocusToGrid } from '@/lib/focus'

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

/** Autosave's serializer: re-stringifies only the sheets an edit replaced. */
const serialize = documentSerializer()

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
  // 'launch' when the app asked by itself on opening, 'asked' when the user or an action did.
  const [access, setAccess] = useState<'launch' | 'asked' | null>(null)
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
  }

  const run = async (cmd: FileCommand) => {
    // Neither of these touches the open flow.
    if (cmd === 'access') return setAccess('asked')
    if (cmd === 'check-updates') return setNotice({ text: checkMessage(await window.api.update.check()) })
    if (file) await commitEdits()
    if (cmd === 'install-update') {
      const result = await window.api.update.install()
      if (!result.ok) setNotice({ text: result.error })
      return
    }
    if (cmd === 'new') return show(await window.api.doc.create())
    if (cmd === 'open') return show(await window.api.doc.openDialog())
    if (cmd === 'import') return show(await window.api.doc.importDialog())
    if (!file) {
      // With no flow open, Cmd+W closes the window like any other app.
      if (cmd === 'close') window.close()
      return
    }
    if (cmd === 'close') {
      await window.api.doc.close()
      setFile(null)
      latest.current = null
      refreshRecents()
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
    if (!prefs.skippedAccess) {
      window.api.hasAccess().then((has) => {
        if (!has) setAccess((a) => a ?? 'launch')
      })
    }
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
        <App
          key={file.session}
          name={file.name}
          initial={file.doc}
          onChange={(doc) => {
            latest.current = doc
            window.api.doc.update(serialize(doc))
          }}
          onFileCommand={run}
        />
      ) : (
        <StartScreen
          recents={recents}
          onNew={() => run('new')}
          onOpen={() => run('open')}
          onImport={() => run('import')}
          onInstallUpdate={() => run('install-update')}
          onOpenRecent={openPath}
          onRemoveRecent={(path) => {
            setRecents((list) => list.filter((r) => r.path !== path))
            window.api.doc.removeRecent(path)
          }}
        />
      )}
      {file && <RenameDialog open={renaming} name={file.name} onCancel={() => setRenaming(false)} onRename={rename} />}
      <AccessDialog
        open={access !== null}
        atLaunch={access === 'launch'}
        onCancel={() => {
          if (access === 'launch') setPrefs((p) => ({ ...p, skippedAccess: true }))
          setAccess(null)
        }}
        onSaved={(saved) => {
          setAccess(null)
          setNotice({ text: saved.kind === 'key' ? 'API key saved.' : `Access code saved for ${saved.name}.` })
        }}
      />
      <Toast message={notice} onDone={() => setNotice(null)} />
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
    <ConfirmDialog
      open={open}
      title="Rename flow"
      confirmLabel="Rename"
      onCancel={onCancel}
      onConfirm={(fields) => {
        const value = fields.get('name')
        onRename(typeof value === 'string' ? value : name)
      }}
      onCloseAutoFocus={returnFocusToGrid}
    >
      <Input name="name" defaultValue={name} autoFocus onFocus={(e) => e.currentTarget.select()} />
    </ConfirmDialog>
  )
}

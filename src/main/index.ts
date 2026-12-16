import { app, BrowserWindow, clipboard, ipcMain, Menu, type MenuItemConstructorOptions } from 'electron'
import { basename, join } from 'node:path'
import { registerAiHandlers } from './ai/ipc'
import { registerBlockfileHandlers } from './blockfiles'
import { startBridge } from './bridge'
import type { GridZoom } from '../shared/view'
import { registerDocumentHandlers } from './documents'
import { registerSpeechHandlers } from './speech'
import { startUpdater } from './updater'
import type { MenuCommand } from '../shared/document'

// In dev, each git worktree (debate-autopilot-<feature>, see AGENTS.md) gets its own saved
// data, so agents running the app in parallel don't share, and lock, one localStorage. The
// main checkout keeps the default profile. Must run before the app is ready.
if (!app.isPackaged) {
  const checkout = basename(app.getAppPath())
  if (checkout !== 'debate-autopilot') app.setPath('userData', join(app.getPath('appData'), checkout))
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 560,
    minHeight: 400,
    show: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    backgroundColor: '#171717',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // Sandboxed preload has no Node access, so nothing in the renderer
      // process can read the main process's environment or filesystem.
      sandbox: true
    }
  })

  win.once('ready-to-show', () => win.show())

  // Zoom scales only the flow grid (see buildMenu), never the whole page: page zoom scales the
  // titlebar's traffic-light inset but not the traffic lights themselves. Chromium remembers a
  // page zoom per origin, so undo any left over from before, and keep pinch from zooming.
  win.webContents.on('did-finish-load', () => {
    win.webContents.setZoomFactor(1)
    win.webContents.setVisualZoomLevelLimits(1, 1)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/** A File menu item the renderer carries out, since it owns the open document's content. */
const command = (label: string, cmd: MenuCommand, accelerator?: string): MenuItemConstructorOptions => ({
  label,
  accelerator,
  click: (_item, win) => {
    const target = win instanceof BrowserWindow ? win : BrowserWindow.getAllWindows()[0]
    target?.webContents.send('menu:command', cmd)
  }
})

const openRecent: MenuItemConstructorOptions = {
  label: 'Open Recent',
  role: 'recentDocuments',
  submenu: [{ role: 'clearRecentDocuments' }]
}

/** Ask the focused window's renderer to zoom the flow grid. */
const zoomGrid = (dir: GridZoom) => () => BrowserWindow.getFocusedWindow()?.webContents.send('view:zoom', dir)

// Custom menu: the default one binds Cmd+R to reload, which we want for renaming a flow, and its
// zoom roles zoom the whole page, where ours zoom just the grid. It also binds Cmd+H to hide
// the app, which we want for highlighting cells, so Hide stays in the menu without a shortcut.
function buildMenu() {
  const isMac = process.platform === 'darwin'
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          command('Check for Updates…', 'check-updates'),
          command('Access Code or API Key…', 'access'),
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { label: `Hide ${app.name}`, click: () => app.hide() },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      {
        label: 'File',
        submenu: [
          command('New Flow', 'new', 'CmdOrCtrl+N'),
          // ⌘O expands or collapses a block in the grid, so Open takes ⌥⌘O (matching ⌥⌘R for Rename).
          command('Open…', 'open', 'CmdOrCtrl+Alt+O'),
          // macOS fills this from app.addRecentDocument.
          ...(isMac ? [openRecent] : []),
          command('Import from ebb or Excel…', 'import', 'CmdOrCtrl+Shift+O'),
          { type: 'separator' },
          // ⌘R renames a flow inside the file, and ⇧⌘R is Force Reload, so the file takes ⌥⌘R.
          command('Rename…', 'rename', 'CmdOrCtrl+Alt+R'),
          command('Save As…', 'save-as', 'CmdOrCtrl+Shift+S'),
          command('Show in Finder', 'reveal'),
          { type: 'separator' },
          command('Close Flow', 'close', 'CmdOrCtrl+W')
        ]
      },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'forceReload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: zoomGrid('reset') },
          { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: zoomGrid('in') },
          // Cmd+Shift+= (Cmd++) too, like the built-in role.
          { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: zoomGrid('in'), visible: false, acceleratorWorksWhenHidden: true },
          { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: zoomGrid('out') },
          { type: 'separator' },
          { role: 'togglefullscreen' }
        ]
      },
      { role: 'windowMenu' }
    ])
  )
}

app.whenReady().then(() => {
  ipcMain.handle('clipboard:read', () => clipboard.readText())
  ipcMain.handle('clipboard:write', (_e, text: string) => clipboard.writeText(text))
  registerAiHandlers()
  registerBlockfileHandlers()
  registerDocumentHandlers()
  registerSpeechHandlers()
  buildMenu()
  createWindow()
  startBridge()
  startUpdater()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

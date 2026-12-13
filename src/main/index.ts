import { app, BrowserWindow, clipboard, ipcMain, Menu } from 'electron'
import { basename, join } from 'node:path'
import { registerAiHandlers } from './ai/ipc'
import { startBridge } from './bridge'
import type { GridZoom } from '../shared/view'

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

/** Ask the focused window's renderer to zoom the flow grid. */
const zoomGrid = (dir: GridZoom) => () => BrowserWindow.getFocusedWindow()?.webContents.send('view:zoom', dir)

// Custom menu: the default one binds Cmd+R to reload, which we want for fill-right, and its
// zoom roles zoom the whole page, where ours zoom just the grid. It also binds Cmd+H to hide
// the app, which we want for highlighting cells, so Hide stays in the menu without a shortcut.
function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: 'about' },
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
  buildMenu()
  createWindow()
  startBridge()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

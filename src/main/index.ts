import { app, BrowserWindow, clipboard, ipcMain, Menu } from 'electron'
import { basename, join } from 'node:path'
import { registerAiHandlers } from './ai/ipc'
import { startBridge } from './bridge'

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

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Custom menu: the default one binds Cmd+R to reload, which we want for fill-right.
function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'forceReload' },
          { role: 'toggleDevTools' },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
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

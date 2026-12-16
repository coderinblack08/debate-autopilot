import { ipcMain } from 'electron'
import type { AiResult } from '../../shared/ai'
import { saveAccess, savedAccess } from './access'
import { devClient } from './client'
import { aiFail, isRoute } from './dispatch'
import { runAi } from './run'

// One IPC channel fronts every route. The renderer sends a route name and a
// plain-data input; it gets back a plain-data result. The saved access code or
// API key, the development key and raw errors never cross the boundary.
export function registerAiHandlers(): void {
  ipcMain.handle('ai:invoke', async (event, name: unknown, input: unknown): Promise<AiResult<unknown>> => {
    if (typeof name !== 'string' || !isRoute(name)) return aiFail('unknown_route', `Unknown AI route: ${String(name)}`)
    const result = await runAi(name, input as never)
    // Ask for a code or key right where it's needed, whichever action needed it.
    if (!result.ok && result.error.code === 'no_access') event.sender.send('menu:command', 'access')
    return result
  })
  ipcMain.handle('access:has', () => devClient() !== null || savedAccess() !== null)
  ipcMain.handle('access:save', (_event, text: unknown) => saveAccess(text))
}

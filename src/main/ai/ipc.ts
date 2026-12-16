import { ipcMain } from 'electron'
import type { AiResult } from '../../shared/ai'
import { aiFail, isRoute } from './dispatch'
import { runAi } from './run'
import { saveAccessCode } from './server'

// One IPC channel fronts every route. The renderer sends a route name and a
// plain-data input; it gets back a plain-data result. The access code, the
// development key and raw errors never cross the boundary.
export function registerAiHandlers(): void {
  ipcMain.handle('ai:invoke', async (event, name: unknown, input: unknown): Promise<AiResult<unknown>> => {
    if (typeof name !== 'string' || !isRoute(name)) return aiFail('unknown_route', `Unknown AI route: ${String(name)}`)
    const result = await runAi(name, input as never)
    // Ask for a code right where it's needed, whichever action needed it.
    if (!result.ok && result.error.code === 'no_access') event.sender.send('menu:command', 'access-code')
    return result
  })
  ipcMain.handle('access:save', (_event, code: unknown) => saveAccessCode(code))
}

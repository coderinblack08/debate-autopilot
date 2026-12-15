import Anthropic from '@anthropic-ai/sdk'
import { ipcMain } from 'electron'
import type { AiErrorCode, AiResult } from '../../shared/ai'
import { getClient, NotConfiguredError } from './client'
import { RefusalError } from './complete'
import { routes } from './routes'

// One IPC channel fronts every route. The renderer sends a route name and a
// plain-data input; it gets back a plain-data result. The client, the key and
// raw SDK errors never cross the boundary.
export function registerAiHandlers(): void {
  ipcMain.handle('ai:invoke', async (_event, name: unknown, input: unknown): Promise<AiResult<unknown>> => {
    if (typeof name !== 'string' || !Object.hasOwn(routes, name)) {
      return fail('unknown_route', `Unknown AI route: ${String(name)}`)
    }
    try {
      const handler = routes[name as keyof typeof routes]
      const data = await handler(input as never, { client: getClient() })
      return { ok: true, data }
    } catch (error) {
      console.error(`[ai:${name}]`, error)
      return toFailure(error)
    }
  })
}

function fail(code: AiErrorCode, message: string): AiResult<never> {
  return { ok: false, error: { code, message } }
}

// Map errors to a small set of codes with messages safe to show in the UI.
// The full error stays in the main-process log.
function toFailure(error: unknown): AiResult<never> {
  if (error instanceof NotConfiguredError) return fail('not_configured', error.message)
  if (error instanceof RefusalError) return fail('refused', error.message)
  if (error instanceof TypeError) return fail('bad_request', error.message)
  if (error instanceof Anthropic.RateLimitError) return fail('rate_limited', 'Rate limited. Try again shortly.')
  if (error instanceof Anthropic.AuthenticationError) return fail('not_configured', 'The Anthropic API key was rejected.')
  if (error instanceof Anthropic.BadRequestError) return fail('bad_request', error.message)
  if (error instanceof Anthropic.APIError) return fail('upstream', `Claude API error${error.status ? ` (${error.status})` : ''}.`)
  return fail('internal', 'Something went wrong. See the app logs.')
}

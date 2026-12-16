import Anthropic from '@anthropic-ai/sdk'
import type { AiErrorCode, AiResult, AiRouteName } from '../../shared/ai'
import { RefusalError, type RouteContext } from './complete'
import { routes } from './routes'

/**
 * Run a route by name and fold any failure into a result that's safe to show. The server
 * runs this for access codes; with an API key the main process runs it directly. The
 * client, the key and raw SDK errors never leave here.
 */
export async function dispatch(name: string, input: unknown, ctx: RouteContext): Promise<AiResult<unknown>> {
  if (!isRoute(name)) return aiFail('unknown_route', `Unknown AI route: ${name}`)
  try {
    return { ok: true, data: await routes[name](input as never, ctx) }
  } catch (error) {
    console.error(`[ai:${name}]`, error)
    return toFailure(error)
  }
}

export const isRoute = (name: string): name is AiRouteName => Object.hasOwn(routes, name)

export function aiFail(code: AiErrorCode, message: string): AiResult<never> {
  return { ok: false, error: { code, message } }
}

// Map errors to a small set of codes with messages safe to show in the UI. The full error
// stays in the log.
export function toFailure(error: unknown): AiResult<never> {
  if (error instanceof RefusalError) return aiFail('refused', error.message)
  if (error instanceof TypeError) return aiFail('bad_request', error.message)
  if (error instanceof Anthropic.RateLimitError) return aiFail('rate_limited', 'Claude is busy. Try again shortly.')
  if (error instanceof Anthropic.AuthenticationError) return aiFail('not_configured', 'Anthropic rejected the API key.')
  if (error instanceof Anthropic.APIConnectionError) return aiFail('offline', "Couldn't reach Claude. Try again shortly.")
  if (error instanceof Anthropic.APIError && /credit balance/i.test(error.message)) {
    return aiFail('upstream', "The API key's Anthropic account is out of credit.")
  }
  if (error instanceof Anthropic.BadRequestError) return aiFail('bad_request', error.message)
  if (error instanceof Anthropic.APIError) {
    return aiFail('upstream', `Claude API error${error.status ? ` (${error.status})` : ''}.`)
  }
  return aiFail('internal', 'Something went wrong. Try again.')
}

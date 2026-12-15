import type { AiInput, AiOutput, AiResult, AiRouteName } from '../../../shared/ai'
import { fail, type DocResult } from '../../../shared/document'

/** Run a Claude route, treating a failed IPC call like an error from the route itself. */
export const callAi = <K extends AiRouteName>(route: K, input: AiInput<K>): Promise<AiResult<AiOutput<K>>> =>
  window.api.ai(route, input).catch(() => ({
    ok: false as const,
    error: { code: 'internal' as const, message: 'Something went wrong. See the app logs.' }
  }))

/** Shown when the running main process predates blockfile support (a hot reload of the renderer). */
export const RESTART_FOR_BLOCKFILES = 'Restart Debate Autopilot to finish loading blockfile support.'

type BlockfileApi = Window['api']['blockfile']

/**
 * Call the main process's blockfile API, folding a missing API or handler and a thrown error
 * into the result's error message so callers only have one failure path to handle.
 */
export async function callBlockfile<T>(
  call: (api: BlockfileApi) => Promise<DocResult<T>>,
  fallback: string
): Promise<DocResult<T>> {
  const api = window.api?.blockfile
  if (!api) return fail(RESTART_FOR_BLOCKFILES)
  try {
    return await call(api)
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    if (/No handler registered|Cannot read properties of undefined/i.test(message)) return fail(RESTART_FOR_BLOCKFILES)
    return fail(message || fallback)
  }
}

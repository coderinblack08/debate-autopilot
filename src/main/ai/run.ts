import type { AiInput, AiOutput, AiResult, AiRouteName } from '../../shared/ai'
import { savedAccess } from './access'
import { clientFor, devClient } from './client'
import { aiFail, dispatch } from './dispatch'
import { callServer } from './server'

/** Run a Claude route: on the server with an access code, or right here with an API key. */
export async function runAi<K extends AiRouteName>(name: K, input: AiInput<K>): Promise<AiResult<AiOutput<K>>> {
  return (await run(name, input)) as AiResult<AiOutput<K>>
}

async function run(name: AiRouteName, input: unknown): Promise<AiResult<unknown>> {
  const dev = devClient()
  if (dev) return dispatch(name, input, { client: dev })
  const access = savedAccess()
  if (!access) return aiFail('no_access', 'Enter an access code or API key to use Claude.')
  if (access.kind === 'code') return callServer(`ai/${name}`, input, access.value)
  const result = await dispatch(name, input, { client: clientFor(access.value) })
  // The user's own key stopped working, so they need to enter another.
  if (!result.ok && result.error.code === 'not_configured') return aiFail('no_access', result.error.message)
  return result
}

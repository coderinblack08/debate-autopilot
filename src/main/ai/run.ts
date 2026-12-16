import type { AiInput, AiOutput, AiResult, AiRouteName } from '../../shared/ai'
import { localClient } from './client'
import { dispatch } from './dispatch'
import { callServer } from './server'

/** Run a Claude route: on the server, or right here in a development build that has its own key. */
export async function runAi<K extends AiRouteName>(name: K, input: AiInput<K>): Promise<AiResult<AiOutput<K>>> {
  const client = localClient()
  const result = client ? await dispatch(name, input, { client }) : await callServer(`ai/${name}`, input)
  return result as AiResult<AiOutput<K>>
}

import type Anthropic from '@anthropic-ai/sdk'
import type { AiInput, AiOutput, AiRouteName } from '../../shared/ai'
import { MODEL } from './client'

export interface RouteContext {
  client: Anthropic
}

type Handlers = {
  [K in AiRouteName]: (input: AiInput<K>, ctx: RouteContext) => Promise<AiOutput<K>>
}

export class RefusalError extends Error {}

// Every route runs in the main process. Inputs arrive from the renderer, so
// treat them as untrusted: validate shape and size before spending tokens.
export const routes: Handlers = {
  async ask({ prompt, system }, { client }) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new TypeError('prompt is required')

    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // On a safety-classifier decline, the API retries on a fallback model
      // inside the same call instead of returning a refusal.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      ...(system ? { system } : {}),
      messages: [{ role: 'user', content: prompt }]
    })

    if (response.stop_reason === 'refusal') throw new RefusalError('The model declined this request.')

    const text = response.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('')
    return { text }
  }
}

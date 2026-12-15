import type Anthropic from '@anthropic-ai/sdk'
import { MODEL } from './client'

export class RefusalError extends Error {}

export interface CompletionRequest {
  system: string
  prompt: string
  model?: string
  maxTokens?: number
  /** Effort, and a JSON schema for structured output. */
  output?: Anthropic.Beta.Messages.BetaOutputConfig
}

/**
 * One single-turn message to Claude, returning the reply's text. On a safety-classifier
 * decline the API retries on a fallback model inside the same call; if that declines too,
 * this throws RefusalError.
 */
export async function complete(
  client: Anthropic,
  { system, prompt, model = MODEL, maxTokens = 16000, output }: CompletionRequest
): Promise<string> {
  const response = await client.beta.messages.create({
    model,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    ...(output ? { output_config: output } : {}),
    system,
    messages: [{ role: 'user', content: prompt }]
  })
  if (response.stop_reason === 'refusal') throw new RefusalError('The model declined this request.')
  return response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
}

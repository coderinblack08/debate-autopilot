import type Anthropic from '@anthropic-ai/sdk'
import { MODEL, type TokenUsage } from './models'

export class RefusalError extends Error {}

/** What a route needs to reach Claude. */
export interface RouteContext {
  client: Anthropic
  /** Called for each model attempt that used tokens, including ones that declined. The server meters with it. */
  onUsage?: (usage: TokenUsage) => void
}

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
  { client, onUsage }: RouteContext,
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
  if (onUsage) {
    // With a fallback, the top-level usage covers only the attempt that answered; `iterations` has them all.
    const attempts = (response.usage.iterations ?? []).filter((i) => i.type === 'message' || i.type === 'fallback_message')
    if (attempts.length === 0) onUsage({ ...response.usage, model: response.model })
    for (const attempt of attempts) onUsage({ ...attempt, model: attempt.model ?? response.model })
  }
  if (response.stop_reason === 'refusal') throw new RefusalError('The model declined this request.')
  return response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
}

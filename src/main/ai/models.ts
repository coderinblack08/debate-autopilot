/** Which Claude model each kind of work uses, and what it costs. No Electron imports: the server uses this too. */
export const MODEL = 'claude-sonnet-5-5'
export const OPUS_MODEL = 'claude-opus-5-5'
export const HAIKU_MODEL = 'claude-haiku-5-5'

/** Dollars per million tokens, which is also micro-dollars per token. */
interface Price {
  input: number
  output: number
}

const PRICES: Record<string, Price> = {
  [MODEL]: { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  [OPUS_MODEL]: { input: 4, output: 20 },
  // The rate for prompts over 100K tokens; shorter ones cost a fifth of this. Either way it's fractions of a cent.
  [HAIKU_MODEL]: { input: 0.5, output: 2.5 }
}

// A model we have no price for (a fallback the API picked) is charged at the dearest rate it could be.
const UNKNOWN: Price = { input: 10, output: 50 }

export interface TokenUsage {
  model: string
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
}

/** What some usage cost, in whole micro-dollars (1,000,000 = $1), rounded up. */
export function costMicros(usage: TokenUsage): number {
  const price = PRICES[usage.model] ?? UNKNOWN
  const input =
    usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) * 2 + (usage.cache_read_input_tokens ?? 0)
  return Math.ceil(input * price.input + usage.output_tokens * price.output)
}

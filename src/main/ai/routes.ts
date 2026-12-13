import type Anthropic from '@anthropic-ai/sdk'
import type { AiInput, AiOutput, AiRouteName } from '../../shared/ai'
import { MODEL } from './client'
import { cardPrompt, cleanExtension, stripFrontmatter, validateCard } from './extendCard'
import { matchBlocksPrompt, parseMatchBlocksResponse, validateMatchBlocks } from './matchBlocks'
import { PLAN_SCHEMA, planPrompt, validatePlan, validatePlanInput } from './planBackfill'
import extendCardSkill from './skills/extend-card.md?raw'
import matchBlocksSkill from './skills/match-blocks.md?raw'
import backfillSpeechSkill from './skills/backfill-speech.md?raw'

const EXTEND_CARD_SYSTEM = stripFrontmatter(extendCardSkill)
const MATCH_BLOCKS_SYSTEM = stripFrontmatter(matchBlocksSkill)
const BACKFILL_SPEECH_SYSTEM = stripFrontmatter(backfillSpeechSkill)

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
  },

  // Cmd+E on a card: one or two sentences plus "---that's Author", written from the card's
  // body by the rules in skills/extend-card.md. Low effort keeps it quick; it's a summary.
  async extendCard(input, { client }) {
    const card = validateCard(input)
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: EXTEND_CARD_SYSTEM,
      messages: [{ role: 'user', content: cardPrompt(card) }]
    })

    if (response.stop_reason === 'refusal') throw new RefusalError('The model declined this request.')

    const text = cleanExtension(
      response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
    )
    if (!text) throw new RefusalError('The model returned an empty extension.')
    return { text }
  },

  // Match 2AC arguments to Level 3 block headers in an attached blockfile (2NC / 1NR only),
  // using the rules in skills/match-blocks.md and any user-defined abbreviations.
  async matchBlocks(input, { client }) {
    const req = validateMatchBlocks(input)
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium' },
      system: MATCH_BLOCKS_SYSTEM,
      messages: [{ role: 'user', content: matchBlocksPrompt(req) }]
    })

    if (response.stop_reason === 'refusal') throw new RefusalError('The model declined this request.')

    const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
    return { matches: parseMatchBlocksResponse(text, req) }
  },

  // Backfilling a speech: Claude reads the outline (headings, tags, cites, analytics; never
  // card bodies) and the round's flows, and says which lines are which position and where
  // each goes. Structured output, so the answer is JSON the schema allows; validatePlan
  // then checks it against the outline and flows it was given.
  async planBackfill(input, { client }) {
    const request = validatePlanInput(input)
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: PLAN_SCHEMA } },
      system: BACKFILL_SPEECH_SYSTEM,
      messages: [{ role: 'user', content: planPrompt(request) }]
    })

    if (response.stop_reason === 'refusal') throw new RefusalError('The model declined this request.')

    const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
    try {
      return validatePlan(JSON.parse(text), request)
    } catch (err) {
      throw new RefusalError(`The model's plan couldn't be used (${(err as Error).message}).`)
    }
  }
}

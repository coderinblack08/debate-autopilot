import type Anthropic from '@anthropic-ai/sdk'
import type { AiInput, AiOutput, AiRouteName } from '../../shared/ai'
import { OPUS_MODEL } from './client'
import { complete, RefusalError } from './complete'
import { cardPrompt, cleanExtension, validateCard } from './extendCard'
import { matchBlocksPrompt, parseMatchBlocksResponse, validateMatchBlocks } from './matchBlocks'
import { PLAN_SCHEMA, planPrompt, validatePlan, validatePlanInput } from './planBackfill'
import { stripFrontmatter } from './reply'
import extendCardSkill from './skills/extend-card.md?raw'
import matchBlocksSkill from './skills/match-blocks.md?raw'
import backfillSpeechSkill from './skills/backfill-speech.md?raw'

const EXTEND_CARD_SYSTEM = stripFrontmatter(extendCardSkill)
const MATCH_BLOCKS_SYSTEM = stripFrontmatter(matchBlocksSkill)
const BACKFILL_SPEECH_SYSTEM = stripFrontmatter(backfillSpeechSkill)

interface RouteContext {
  client: Anthropic
}

type Handlers = {
  [K in AiRouteName]: (input: AiInput<K>, ctx: RouteContext) => Promise<AiOutput<K>>
}

// Every route runs in the main process. Inputs arrive from the renderer, so
// treat them as untrusted: validate shape and size before spending tokens.
export const routes: Handlers = {
  // Cmd+E on a card: one or two sentences plus "---that's Author", written from the card's
  // body by the rules in skills/extend-card.md. Low effort keeps it quick; it's a summary.
  async extendCard(input, { client }) {
    const card = validateCard(input)
    const reply = await complete(client, {
      system: EXTEND_CARD_SYSTEM,
      prompt: cardPrompt(card),
      output: { effort: 'low' }
    })
    const text = cleanExtension(reply)
    if (!text) throw new RefusalError('The model returned an empty extension.')
    return { text }
  },

  // Match 2AC arguments to Level 3 block headers in an attached blockfile (2NC / 1NR only),
  // using the rules in skills/match-blocks.md and any user-defined abbreviations.
  async matchBlocks(input, { client }) {
    const req = validateMatchBlocks(input)
    const reply = await complete(client, {
      model: OPUS_MODEL,
      system: MATCH_BLOCKS_SYSTEM,
      prompt: matchBlocksPrompt(req),
      output: { effort: 'medium' }
    })
    return { matches: parseMatchBlocksResponse(reply, req) }
  },

  // Backfilling a speech: Claude reads the outline (headings, tags, cites, analytics; never
  // card bodies) and the round's flows, and says which lines are which position and where
  // each goes. Structured output, so the answer is JSON the schema allows; validatePlan
  // then checks it against the outline and flows it was given.
  async planBackfill(input, { client }) {
    const request = validatePlanInput(input)
    const reply = await complete(client, {
      system: BACKFILL_SPEECH_SYSTEM,
      prompt: planPrompt(request),
      output: { effort: 'low', format: { type: 'json_schema', schema: PLAN_SCHEMA } }
    })
    try {
      return validatePlan(JSON.parse(reply), request)
    } catch (err) {
      throw new RefusalError(`The model's plan couldn't be used (${(err as Error).message}).`)
    }
  }
}

/**
 * The server released apps call, a Cloudflare Worker. It holds the Anthropic key, so the app
 * doesn't have to, and runs the same routes the app runs locally in development.
 *
 * It only runs those routes; it never forwards a caller's own request to Claude. So a leaked
 * access code is good for extending cards and matching blocks within one person's monthly
 * allowance, and nothing else.
 *
 * `POST /v1/ai/<route>` runs a route and `POST /v1/access` checks a code. Both take
 * `Authorization: Bearer <code>` and answer with an `AiResult`.
 */
import Anthropic from '@anthropic-ai/sdk'
import { aiFail, dispatch, isRoute } from '../../src/main/ai/dispatch'
import { costMicros } from '../../src/main/ai/models'
import type { AiErrorCode, AiResult } from '../../src/shared/ai'
import { findInvite, hold, monthOf, settle } from './access'

export interface Env {
  DB: D1Database
  ANTHROPIC_API_KEY: string
}

/** Far more than a big blockfile's headings and tags; this caps what one request can cost. */
const MAX_BODY_BYTES = 512 * 1024

const STATUS: Partial<Record<AiErrorCode, number>> = {
  no_access: 401,
  over_limit: 402,
  unknown_route: 404,
  bad_request: 400,
  rate_limited: 429,
  refused: 422
}

const reply = (result: AiResult<unknown>) =>
  Response.json(result, { status: result.ok ? 200 : (STATUS[result.error.code] ?? 502) })

/**
 * What to hold before a request's real cost is known: its whole body as Opus input (three
 * bytes a token is on the high side), plus a typical reply.
 */
const estimate = (bytes: number) => Math.ceil((bytes / 3) * 4) + 20_000

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (request.method !== 'POST' || !pathname.startsWith('/v1/')) return new Response('Not found', { status: 404 })

    const invite = await findInvite(env.DB, request)
    if (!invite) return reply(aiFail('no_access', "That access code isn't valid."))
    if (pathname === '/v1/access') return reply({ ok: true, data: { name: invite.name } })

    const route = pathname.startsWith('/v1/ai/') ? pathname.slice('/v1/ai/'.length) : ''
    if (!isRoute(route)) return reply(aiFail('unknown_route', 'Unknown AI route. Update Debate Autopilot and try again.'))

    const body = await request.arrayBuffer()
    if (body.byteLength > MAX_BODY_BYTES) return reply(aiFail('bad_request', 'That is too much text to send at once.'))
    let input: unknown
    try {
      input = JSON.parse(new TextDecoder().decode(body))
    } catch {
      return reply(aiFail('bad_request', "The request couldn't be read."))
    }

    const month = monthOf(new Date())
    const held = estimate(body.byteLength)
    if (!(await hold(env.DB, invite, month, held))) {
      return reply(aiFail('over_limit', "You've used this month's Claude allowance. It resets on the 1st."))
    }

    let cost = 0
    const work = dispatch(route, input, {
      client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }),
      onUsage: (usage) => (cost += costMicros(usage))
    }).finally(() => settle(env.DB, invite, month, held, cost))
    // Settle up even if the app goes away before the answer does.
    ctx.waitUntil(work)
    return reply(await work)
  }
} satisfies ExportedHandler<Env>

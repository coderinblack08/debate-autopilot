import { describe, expect, it } from 'vitest'
import { definition } from '../src/plugin'
import { revealToast, sendToast } from '../src/toasts'
import { countMissingEvidence, flowPayload, lineKey, narrowToHeader, revealPayload } from '../src/wire'

const extract: ExtractResult = {
  ok: true,
  docId: 'doc-1',
  docTitle: 'AT - Cap K',
  items: [
    { kind: 'block', text: 'AT: Cap K', source: 'cmsrc1.block' },
    { kind: 'tag', text: 'Growth is Sustainable', source: 'cmsrc1.tag' },
    { kind: 'cite', text: 'Smith 24', source: 'cmsrc1.cite' }
  ]
}

interface Fake {
  api: CardMirrorPluginApi
  toasts: string[]
  posts: { appId: string; route: string; body: unknown }[]
}

function fake(options: {
  extract?: ExtractResult | ExtractError
  post?: FlowPostResult
  settings?: Record<string, PluginSettingValue>
}): Fake {
  const toasts: string[] = []
  const posts: Fake['posts'] = []
  const api: CardMirrorPluginApi = {
    appVersion: '1.19.0',
    extractSelection: () => options.extract ?? extract,
    flowPost: async (appId, route, body) => {
      posts.push({ appId, route, body })
      return options.post ?? { ok: true, status: 200, body: { ok: true, sheet: 'Off 1', written: 2 } }
    },
    showToast: (message) => void toasts.push(message),
    settings: {
      // Like the host: an unset value reads as the declared default.
      get: (key) => options.settings?.[key] ?? definition.settings?.find((s) => s.key === key)?.default
    }
  }
  return { api, toasts, posts }
}

const run = (id: string, api: CardMirrorPluginApi) =>
  definition.commands.find((command) => command.id === `cardmirror-autopilot.${id}`)!.run(api)

describe('definition', () => {
  it('prefixes every command id with the plugin id, as the registry requires', () => {
    for (const command of definition.commands) expect(command.id.startsWith(`${definition.id}.`)).toBe(true)
  })

  it('declares select defaults that are among the options', () => {
    for (const setting of definition.settings ?? []) {
      if (setting.type === 'select') expect(setting.options).toContain(setting.default)
    }
  })
})

describe('wire', () => {
  it('sends one item per extracted line, in order, each with its token and key', () => {
    expect(flowPayload(extract, 'column', 2)).toEqual({
      mode: 'column',
      space: 2,
      docTitle: 'AT - Cap K',
      items: [
        { kind: 'block', text: 'AT: Cap K', source: 'cmsrc1.block', key: 'doc-1|at: cap k' },
        { kind: 'tag', text: 'Growth is Sustainable', source: 'cmsrc1.tag', key: 'doc-1|growth is sustainable' },
        { kind: 'cite', text: 'Smith 24', source: 'cmsrc1.cite', key: 'doc-1|smith 24' }
      ]
    })
  })

  it('attaches the card body to tags only, and only when one is found', () => {
    const card = { body: 'Growth decouples from emissions.' }
    const items = flowPayload(extract, 'column', 0, (tag) => (tag === 'Growth is Sustainable' ? card : null)).items
    expect(items.map((item) => item.card)).toEqual([undefined, card, undefined])
  })

  it('marks a send from a build that reads cards, even when no body is found, so the app can tell an old build apart', () => {
    expect(flowPayload(extract, 'column', 0, () => null).cards).toBe(true)
    expect(flowPayload(extract, 'column', 0)).not.toHaveProperty('cards')
  })

  it('mints the same key for the same line whatever its capitalization, and a different one per document', () => {
    expect(lineKey('doc-1', 'Growth Is Sustainable')).toBe(lineKey('doc-1', 'growth is sustainable'))
    expect(lineKey('doc-1', 'x')).not.toBe(lineKey('doc-2', 'x'))
  })

  it('reveals by the same keys a send stored, without duplicates', () => {
    const twice = { ...extract, items: [...extract.items, extract.items[1]!] }
    expect(revealPayload(twice).keys).toEqual(flowPayload(extract, 'column', 0).items.map((item) => item.key))
  })

  it('narrows an expanded section to just its header when the cursor is on a matching header', () => {
    expect(narrowToHeader(extract, 'block')).toEqual({ ...extract, items: [extract.items[0]!] })
    expect(narrowToHeader(extract, null)).toBe(extract)
    expect(narrowToHeader(extract, 'hat')).toBe(extract)
  })

  it('attaches narrowed section children (with card bodies) onto the header item for Cmd+O expansion', () => {
    const card = { body: 'Growth decouples from emissions.', highlighted: 'Growth decouples' }
    const payload = flowPayload(extract, 'column', 0, (tag) => (tag === 'Growth is Sustainable' ? card : null), 'block')
    expect(payload.items).toEqual([
      {
        kind: 'block',
        text: 'AT: Cap K',
        source: 'cmsrc1.block',
        key: 'doc-1|at: cap k',
        children: [
          {
            kind: 'tag',
            text: 'Growth is Sustainable',
            source: 'cmsrc1.tag',
            key: 'doc-1|growth is sustainable',
            card
          },
          {
            kind: 'cite',
            text: 'Smith 24',
            source: 'cmsrc1.cite',
            key: 'doc-1|smith 24'
          }
        ]
      }
    ])
  })

  it('counts cited cards missing evidence across top-level items and block children, ignoring uncited tags', () => {
    const payload = flowPayload(
      {
        ok: true,
        docId: 'doc-1',
        docTitle: 'Block',
        items: [
          { kind: 'block', text: 'AT: Cap K', source: 's0' },
          { kind: 'tag', text: 'Uncited analytic tag', source: 's1' },
          { kind: 'tag', text: 'Card with undertag', source: 's2' },
          { kind: 'undertag', text: 'Sub-claim', source: 's3' },
          { kind: 'cite', text: 'Smith 24', source: 's4' },
          { kind: 'tag', text: 'Card with evidence', source: 's5' },
          { kind: 'cite', text: 'Lee 25', source: 's6' }
        ]
      },
      'column',
      0,
      (tag) => (tag === 'Card with evidence' ? { body: 'Warrant.' } : null),
      'block'
    )
    expect(countMissingEvidence(payload.items)).toBe(1)
  })
})

describe('send', () => {
  it('posts the selection to the app and reports where it landed', async () => {
    const { api, posts, toasts } = fake({})
    await run('send', api)
    expect(posts).toEqual([
      { appId: 'debate-autopilot', route: '/flow', body: { ...flowPayload(extract, 'column', 0), cards: true } }
    ])
    expect(toasts).toEqual(['Sent 2 cells to Off 1.'])
  })

  it('follows the layout and spacing settings', async () => {
    const { api, posts } = fake({ settings: { layout: 'Everything in one cell', space: 3 } })
    await run('send', api)
    expect(posts[0]!.body).toMatchObject({ mode: 'cell', space: 3 })
  })

  it('keeps spacing inside what the app accepts', async () => {
    const { api, posts } = fake({ settings: { space: 99 } })
    await run('send', api)
    expect(posts[0]!.body).toMatchObject({ space: 10 })
  })

  it('sends one cell on request without touching the layout setting', async () => {
    const { api, posts } = fake({})
    await run('sendAsOneCell', api)
    expect(posts[0]!.body).toMatchObject({ mode: 'cell' })
  })

  it('says what to do instead of posting when there is nothing to extract', async () => {
    const { api, posts, toasts } = fake({ extract: { ok: false, error: 'no-heading-at-cursor' } })
    await run('send', api)
    expect(posts).toEqual([])
    expect(toasts).toEqual(['Put the cursor in a card or under a heading first.'])
  })
})

describe('reveal', () => {
  it('posts the keys and names the flow holding the match', async () => {
    const { api, posts, toasts } = fake({
      post: { ok: true, status: 200, body: { ok: true, matches: 1, sheets: ['Off 1'] } }
    })
    await run('reveal', api)
    expect(posts).toEqual([{ appId: 'debate-autopilot', route: '/reveal', body: revealPayload(extract) }])
    expect(toasts).toEqual(['1 cell on Off 1.'])
  })
})

describe('toasts', () => {
  it('explains each way the app can be unreachable', () => {
    expect(sendToast({ ok: false, error: 'app-not-running' })).toBe(
      "Debate Autopilot isn't running. Start it and try again."
    )
    expect(sendToast({ ok: false, error: 'no-such-app' })).toMatch(/Launch it once/)
  })

  it('translates the errors the app answers with', () => {
    const noFlow: FlowPostResult = { ok: true, status: 200, body: { ok: false, error: 'no-active-sheet' } }
    expect(sendToast(noFlow)).toBe('Add a flow in Debate Autopilot first.')
    expect(sendToast({ ok: true, status: 200, body: { ok: false, error: 'something-new' } })).toBe(
      'Debate Autopilot reported: something-new.'
    )
  })

  it('never calls a non-200 or bodiless answer a success', () => {
    expect(sendToast({ ok: true, status: 500, body: null })).toBe('Debate Autopilot answered HTTP 500.')
    expect(sendToast({ ok: true, status: 504, body: { ok: false, error: 'timeout' } })).toBe(
      'Debate Autopilot took too long to answer.'
    )
  })

  it('reports reveal results by how many cells and where', () => {
    const reply = (body: unknown): FlowPostResult => ({ ok: true, status: 200, body })
    expect(revealToast(reply({ ok: true, matches: 0, sheets: [] }))).toBe('Not on the flow.')
    expect(revealToast(reply({ ok: true, matches: 3, sheets: ['Aff 1', 'Off 2'] }))).toBe(
      '3 cells across Aff 1, Off 2.'
    )
  })

  it('notes when cited cards sent without readable evidence', () => {
    const okReply: FlowPostResult = { ok: true, status: 200, body: { ok: true, sheet: 'Off 1', written: 3 } }
    expect(sendToast(okReply, 1)).toBe('Sent 3 cells to Off 1 (1 card had no readable evidence for ⌘E).')
    expect(sendToast(okReply, 2)).toBe('Sent 3 cells to Off 1 (2 cards had no readable evidence for ⌘E).')
  })
})

import { describe, expect, it } from 'vitest'
import {
  findMatches,
  jumpMessage,
  layoutFlow,
  nextMatch,
  parseFlowRequest,
  parseRevealRequest,
  type FlowRequest,
  sentWithoutCards
} from './cardmirror'
import { speechesFor, type Flow, type Row } from './flows'
import { applyChanges, deleteRows, getCell, getSource, insertRows } from './grid'

const NEG = speechesFor('neg')

const request = (over: Partial<FlowRequest> = {}): FlowRequest => ({
  mode: 'column',
  docTitle: 'AT - Cap K',
  space: 0,
  items: [
    { kind: 'block', text: 'AT: Cap K', source: 'tok-block', key: 'd|at: cap k' },
    { kind: 'tag', text: 'Growth is sustainable', source: 'tok-tag', key: 'd|growth is sustainable' },
    { kind: 'cite', text: 'Smith 24', source: 'tok-cite', key: 'd|smith 24' },
    { kind: 'analytic', text: 'No link', source: 'tok-analytic', key: 'd|no link' }
  ],
  ...over
})

/** Send `req` into an empty neg flow at `at` and return the rows. */
const sent = (req: FlowRequest, at = { r: 0, c: 0 }, rows: Row[] = []) =>
  applyChanges(rows, NEG, layoutFlow(req, at, rows, NEG).changes)

describe('parseFlowRequest', () => {
  it('accepts what the plugin posts', () => {
    expect(parseFlowRequest(request())).toEqual(request())
  })

  it('rejects bodies with nothing to write', () => {
    expect(parseFlowRequest(null)).toBeNull()
    expect(parseFlowRequest({ items: [] })).toBeNull()
    expect(parseFlowRequest({ items: [{ kind: 'tag', text: '   ' }] })).toBeNull()
    expect(parseFlowRequest({ items: [{ kind: 'tag' }] })).toBeNull()
  })

  it('defaults to a column, clamps spacing, and tolerates items without a token', () => {
    const parsed = parseFlowRequest({ items: [{ kind: 'tag', text: ' T ' }], space: 99, mode: 'sideways' })
    expect(parsed).toEqual({ mode: 'column', docTitle: '', space: 10, items: [{ kind: 'tag', text: 'T' }] })
  })
})

describe('card bodies', () => {
  const withCard = (card: unknown) =>
    request({
      items: [
        { kind: 'tag', text: 'Growth is sustainable', source: 'tok-tag', card } as FlowRequest['items'][number],
        { kind: 'cite', text: 'Smith 24', source: 'tok-cite' }
      ]
    })

  it('keeps a card body on the cell its tag lands in', () => {
    const card = { body: 'Decoupling is real.', highlighted: 'Decoupling' }
    const rows = sent(parseFlowRequest(withCard(card))!)
    expect(getSource(rows, NEG, 0, 0)?.card).toEqual(card)
  })

  it('drops a malformed or empty body instead of the send, and clips an oversized body', () => {
    for (const bad of ['text', { body: 5 }, { body: '  ' }]) {
      const parsed = parseFlowRequest(withCard(bad))!
      expect(parsed.items[0].card).toBeUndefined()
      expect(getSource(sent(parsed), NEG, 0, 0)?.card).toBeUndefined()
    }
    const oversized = parseFlowRequest(withCard({ body: 'x'.repeat(50_001) }))!
    expect(oversized.items[0].card?.body).toHaveLength(50_000)
    expect(getSource(sent(oversized), NEG, 0, 0)?.card?.body).toHaveLength(50_000)
  })

  it('keeps undertags in the same cell as their tag and cite so the card evidence stays attached', () => {
    const card = { body: 'Empirical evidence proves decoupling.' }
    const parsed = parseFlowRequest(
      request({
        items: [
          { kind: 'tag', text: 'Growth is sustainable', source: 'tok-tag', key: 'd|tag', card },
          { kind: 'undertag', text: 'Multiple studies confirm', source: 'tok-ut', key: 'd|ut' },
          { kind: 'cite', text: 'Smith 24', source: 'tok-cite', key: 'd|cite' }
        ]
      })
    )!
    const rows = sent(parsed)
    expect(rows).toHaveLength(1)
    expect(getCell(rows, NEG, 0, 0)).toBe('Growth is sustainable\nMultiple studies confirm\nSmith 24')
    expect(getSource(rows, NEG, 0, 0)).toEqual({
      token: 'tok-tag',
      title: 'AT - Cap K',
      keys: ['d|tag', 'd|ut', 'd|cite'],
      cites: [2],
      card
    })
  })
})

describe('a plugin too old to read cards', () => {
  const tag = { kind: 'tag', text: 'Growth is sustainable', source: 'tok-tag' }

  it('is recognised by tags arriving without the marker newer builds send, including inside block children', () => {
    expect(sentWithoutCards(parseFlowRequest({ items: [tag] })!)).toBe(true)
    expect(sentWithoutCards(parseFlowRequest({ items: [tag], cards: true })!)).toBe(false)
    expect(
      sentWithoutCards(
        parseFlowRequest({ items: [{ kind: 'block', text: 'AT: Cap K', children: [tag] }] })!
      )
    ).toBe(true)
  })

  it('is not blamed when a current build finds no body under a tag, or when no card was sent', () => {
    expect(parseFlowRequest({ items: [tag], cards: true })!.items[0].card).toBeUndefined()
    expect(sentWithoutCards(parseFlowRequest({ items: [tag], cards: true })!)).toBe(false)
    expect(sentWithoutCards(parseFlowRequest({ items: [{ kind: 'analytic', text: 'No link' }] })!)).toBe(false)
  })
})

describe('layoutFlow', () => {
  it('gives each line a cell down the active column and folds a cite into the cell above', () => {
    const placed = layoutFlow(request(), { r: 3, c: 2 }, [], NEG)
    expect(placed.changes.map(({ r, c, value }) => ({ r, c, value }))).toEqual([
      { r: 3, c: 2, value: 'AT: Cap K' },
      { r: 4, c: 2, value: 'Growth is sustainable\nSmith 24' },
      { r: 5, c: 2, value: 'No link' }
    ])
    expect(placed.written).toBe(3)
  })

  it('links each cell to its first line and keeps the folded cite findable', () => {
    const rows = sent(request())
    expect(getSource(rows, NEG, 1, 0)).toEqual({
      token: 'tok-tag',
      keys: ['d|growth is sustainable', 'd|smith 24'],
      title: 'AT - Cap K',
      cites: [1]
    })
  })

  it('records which lines are cites so they can render muted, in either mode', () => {
    expect(getSource(sent(request()), NEG, 0, 0)?.cites).toBeUndefined()
    expect(getSource(sent(request({ mode: 'cell' })), NEG, 0, 0)?.cites).toEqual([2])
    const multiline = request({ mode: 'cell', items: [
      { kind: 'tag', text: 'Line one\nline two', source: 't' },
      { kind: 'cite', text: 'Smith 24', source: 'c' }
    ] })
    expect(getSource(sent(multiline), NEG, 0, 0)?.cites).toEqual([2])
  })

  it('marks pockets, hats and blocks as headings and nothing else', () => {
    const rows = sent(request())
    expect(getSource(rows, NEG, 0, 0)?.heading).toBe(true)
    expect(getSource(rows, NEG, 1, 0)?.heading).toBeUndefined()
    // A header sent on its own in cell mode (e.g. Cmd+Alt+F on a header) is still a heading.
    const soloHeader = sent(request({ mode: 'cell', items: [{ kind: 'block', text: 'AT: Cap K', source: 'tok-block' }] }))
    expect(getSource(soloHeader, NEG, 0, 0)?.heading).toBe(true)
  })

  it('lets a cite stand alone when nothing precedes it', () => {
    const placed = layoutFlow(request({ items: [{ kind: 'cite', text: 'Smith 24', source: 't' }] }), { r: 0, c: 0 }, [], NEG)
    expect(placed.changes).toHaveLength(1)
    expect(placed.changes[0].value).toBe('Smith 24')
  })

  it('joins everything into one cell in cell mode, linked to the first line', () => {
    const rows = sent(request({ mode: 'cell' }))
    expect(rows).toHaveLength(1)
    expect(getCell(rows, NEG, 0, 0)).toBe('AT: Cap K\nGrowth is sustainable\nSmith 24\nNo link')
    expect(getSource(rows, NEG, 0, 0)).toMatchObject({ token: 'tok-block' })
    expect(getSource(rows, NEG, 0, 0)?.keys).toHaveLength(4)
    expect(getSource(rows, NEG, 0, 0)?.heading).toBeUndefined()
  })

  it('moves the cursor past the send and its spacing so the next send stacks below', () => {
    expect(layoutFlow(request({ space: 2 }), { r: 3, c: 2 }, [], NEG).next).toEqual({ r: 8, c: 2 })
  })

  it('never writes over text: a covered column moves below the send, links and all, and other columns stay put', () => {
    const before = applyChanges(sent(request()), NEG, [
      { r: 1, c: 1, value: 'their answer' },
      { r: 2, c: 0, value: 'typed by hand', src: null }
    ])
    const one = request({ space: 1, items: [{ kind: 'analytic', text: 'New arg' }] })
    const rows = sent(one, { r: 1, c: 0 }, before)

    expect([0, 1, 2, 3, 4].map((r) => getCell(rows, NEG, r, 0))).toEqual([
      'AT: Cap K',
      'New arg',
      '',
      'Growth is sustainable\nSmith 24',
      'typed by hand'
    ])
    // The unlinked new cell didn't inherit the link of the cell it displaced, and that link moved with its text.
    expect(getSource(rows, NEG, 1, 0)).toBeUndefined()
    expect(getSource(rows, NEG, 3, 0)?.token).toBe('tok-tag')
    expect(getSource(rows, NEG, 4, 0)).toBeUndefined()
    expect(getCell(rows, NEG, 1, 1)).toBe('their answer')
  })

  it('writes in place when the cells it covers are empty, even with text further down', () => {
    const before = applyChanges([], NEG, [{ r: 3, c: 0, value: 'further down' }])
    const rows = sent(request({ items: [{ kind: 'analytic', text: 'New arg' }] }), { r: 0, c: 0 }, before)
    expect(getCell(rows, NEG, 0, 0)).toBe('New arg')
    expect(getCell(rows, NEG, 3, 0)).toBe('further down')
  })

  it('leaves a cell unlinked when its line came without a token', () => {
    const rows = sent(request({ items: [{ kind: 'tag', text: 'T' }] }))
    expect(getCell(rows, NEG, 0, 0)).toBe('T')
    expect(rows[0].src).toBeUndefined()
  })
})

describe('provenance on the grid', () => {
  it('survives an edit to the cell and goes away when the cell is emptied', () => {
    let rows = sent(request())
    rows = applyChanges(rows, NEG, [{ r: 1, c: 0, value: 'growth good' }])
    expect(getSource(rows, NEG, 1, 0)?.token).toBe('tok-tag')
    rows = applyChanges(rows, NEG, [{ r: 1, c: 0, value: '' }])
    expect(getSource(rows, NEG, 1, 0)).toBeUndefined()
    expect(rows[1].src).toBeUndefined()
  })

  it('follows its row through inserts and deletes', () => {
    let rows = insertRows(sent(request()), 0, 2)
    expect(getSource(rows, NEG, 3, 0)?.token).toBe('tok-tag')
    rows = deleteRows(rows, 0, 2)
    expect(getSource(rows, NEG, 0, 0)?.token).toBe('tok-tag')
  })

  it('does not keep a row alive once all its cells are empty', () => {
    const rows = applyChanges(sent(request()), NEG, [
      { r: 0, c: 0, value: '' },
      { r: 1, c: 0, value: '' },
      { r: 2, c: 0, value: '' }
    ])
    expect(rows).toEqual([])
  })
})

describe('reveal', () => {
  const flows: Flow[] = [
    { id: 'a', name: 'Aff 1', side: 'aff', rows: [] },
    { id: 'n', name: 'Off 1', side: 'neg', rows: sent(request(), { r: 0, c: 0 }) },
    { id: 'n2', name: 'Off 2', side: 'neg', rows: sent(request(), { r: 2, c: 1 }) }
  ]

  it('reads keys from either wire spelling and drops duplicates', () => {
    expect(parseRevealRequest({ keys: ['a', 'a', 'b'] })).toEqual(['a', 'b'])
    expect(parseRevealRequest({ key: 'a' })).toEqual(['a'])
    expect(parseRevealRequest({ keys: [] })).toBeNull()
    expect(parseRevealRequest('a')).toBeNull()
  })

  it('finds every cell a line produced, across flows, including by a folded cite', () => {
    expect(findMatches(flows, ['d|smith 24'])).toEqual([
      { flowId: 'n', flowName: 'Off 1', pos: { r: 1, c: 0 } },
      { flowId: 'n2', flowName: 'Off 2', pos: { r: 3, c: 1 } }
    ])
    expect(findMatches(flows, ['d|never sent'])).toEqual([])
  })

  it('starts at the first match, then walks and wraps on repeat', () => {
    const matches = findMatches(flows, ['d|smith 24'])
    expect(nextMatch(matches, null)).toBe(matches[0])
    expect(nextMatch(matches, { flowId: 'a', pos: { r: 0, c: 0 } })).toBe(matches[0])
    expect(nextMatch(matches, matches[0])).toBe(matches[1])
    expect(nextMatch(matches, matches[1])).toBe(matches[0])
  })
})

describe('jumpMessage', () => {
  const source = { token: 't', title: 'AT - Cap K' }

  it('stays quiet when CardMirror jumped, since it takes focus itself', () => {
    expect(jumpMessage({ ok: true }, source)).toBeNull()
  })

  it('says so when CardMirror is waiting on its consent prompt', () => {
    expect(jumpMessage({ ok: true, pending: true }, source)).toMatch(/Approve/)
  })

  it('names the document to open, from the reply or else from the cell', () => {
    expect(jumpMessage({ ok: false, error: 'doc-not-open', docTitle: 'Renamed' }, source)).toBe(
      'Open "Renamed" in CardMirror first.'
    )
    expect(jumpMessage({ ok: false, error: 'doc-not-open' }, source)).toBe('Open "AT - Cap K" in CardMirror first.')
  })

  it('surfaces a code it has never seen rather than hiding it', () => {
    expect(jumpMessage({ ok: false, error: 'brand-new' }, source)).toBe("CardMirror couldn't jump (brand-new).")
  })
})

describe('block children', () => {
  it('parses and folds header children into blockItems with cites and cards intact', () => {
    const parsed = parseFlowRequest({
      mode: 'column',
      docTitle: 'AT - Cap K',
      cards: true,
      items: [
        {
          kind: 'block',
          text: 'AT: Cap K',
          source: 'cmsrc1.block',
          key: 'd|at: cap k',
          children: [
            { kind: 'analytic', text: '1. No alt solvency', source: 'cmsrc1.a', key: 'd|1. no alt solvency' },
            {
              kind: 'tag',
              text: 'Growth is sustainable',
              source: 'cmsrc1.tag',
              key: 'd|growth is sustainable',
              card: { body: 'Green tech decouples GDP from carbon.', highlighted: 'Green tech decouples' }
            },
            { kind: 'cite', text: 'Smith 24', source: 'cmsrc1.cite', key: 'd|smith 24' }
          ]
        }
      ]
    })
    expect(parsed).not.toBeNull()
    const placed = layoutFlow(parsed!, { r: 0, c: 0 }, [], ['1NC', '2AC'])
    expect(placed.written).toBe(1)
    expect(placed.changes[0].src?.heading).toBe(true)
    expect(placed.changes[0].src?.blockItems).toEqual([
      {
        text: '1. No alt solvency',
        token: 'cmsrc1.a',
        keys: ['d|1. no alt solvency']
      },
      {
        text: 'Growth is sustainable\nSmith 24',
        token: 'cmsrc1.tag',
        keys: ['d|growth is sustainable', 'd|smith 24'],
        cites: [1],
        card: { body: 'Green tech decouples GDP from carbon.', highlighted: 'Green tech decouples' }
      }
    ])
  })
})

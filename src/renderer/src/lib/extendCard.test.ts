import { describe, expect, it } from 'vitest'
import { cardRequest, extendingLabel, findCard, noCardMessage, pendingTargets, placeExtension } from './extendCard'
import { speechesFor, type CellSource, type Row } from './flows'

const NEG = speechesFor('neg') // 1NC 2AC 2NC 1NR 1AR 2NR 2AR
const card = { body: 'Russia wants unilateral development.', highlighted: 'unilateral' }
const src = (token: string, extra: Partial<CellSource> = {}): CellSource => ({ token, cites: [1], card, ...extra })

describe('cardRequest', () => {
  it('splits the cell into tag and cite and adds the body', () => {
    expect(cardRequest('No RCA in the Arctic.\nDagaev 25', src('t'))).toEqual({
      tag: 'No RCA in the Arctic.',
      cite: 'Dagaev 25',
      body: card.body,
      highlighted: 'unilateral'
    })
  })

  it('needs a body and a tag', () => {
    expect(cardRequest('Tag\nCite', { token: 't', cites: [1] })).toBeNull()
    expect(cardRequest('Dagaev 25', src('t', { cites: [0] }))).toBeNull()
  })
})

describe('noCardMessage', () => {
  it('says to reload the plugin when resending through the same old build would change nothing', () => {
    expect(noCardMessage(true)).toMatch(/older Autopilot plugin.*Load cardmirror-plugin\/plugin\.js again/)
    expect(noCardMessage(false)).toMatch(/Send it from CardMirror again/)
    expect(noCardMessage(false)).not.toMatch(/plugin/)
  })
})

describe('findCard', () => {
  const rows: Row[] = [{}, { '1NC': 'a', src: { '1NC': src('a') } }, { '2NC': 'b', src: { '2NC': src('b') } }]

  it('finds the card where it was, or wherever it moved to', () => {
    expect(findCard(rows, NEG, 'a', { r: 1, c: 0 })).toEqual({ r: 1, c: 0 })
    expect(findCard(rows, NEG, 'a', { r: 0, c: 0 })).toEqual({ r: 1, c: 0 })
    expect(findCard(rows, NEG, 'b', { r: 0, c: 0 })).toEqual({ r: 2, c: 2 })
  })

  it('gives up once the card is gone', () => {
    expect(findCard(rows, NEG, 'gone', { r: 1, c: 0 })).toBeNull()
  })
})

describe('placeExtension', () => {
  const rows: Row[] = [{ '1NC': 'Card', src: { '1NC': src('a') } }]

  it("writes into the team's next speech on the same row, marked as an extension", () => {
    const res = placeExtension(rows, NEG, { r: 0, c: 0 }, "X---that's Dagaev.")
    expect(res).toMatchObject({ ok: true, target: { r: 0, c: 2 } })
    if (!res.ok) return
    expect(res.rows[0]['2NC']).toBe("X---that's Dagaev.")
    expect(res.rows[0].ext).toEqual({ '2NC': true })
    // The card itself is untouched.
    expect(res.rows[0]['1NC']).toBe('Card')
    expect(res.rows[0].src).toEqual(rows[0].src)
  })

  it('shifts a taken cell down instead of overwriting it', () => {
    const taken: Row[] = [{ ...rows[0], '2NC': 'Existing' }, { '2NC': 'Below' }]
    const res = placeExtension(taken, NEG, { r: 0, c: 0 }, 'Ext')
    if (!res.ok) throw new Error(res.error)
    expect(res.rows.map((r) => r['2NC'])).toEqual(['Ext', 'Existing', 'Below'])
  })

  it('puts a 2NC card’s extension in the 2NR, past the 1NR in the same block', () => {
    const block: Row[] = [{ '2NC': 'Card', src: { '2NC': src('a') }, '1NR': 'Other half' }]
    const res = placeExtension(block, NEG, { r: 0, c: NEG.indexOf('2NC') }, 'Ext')
    if (!res.ok) throw new Error(res.error)
    expect(res.target).toEqual({ r: 0, c: NEG.indexOf('2NR') })
    expect(res.rows[0]).toMatchObject({ '1NR': 'Other half', '2NR': 'Ext', ext: { '2NR': true } })
  })

  it("refuses the team's last speech", () => {
    expect(placeExtension([], NEG, { r: 0, c: 6 }, 'Ext')).toEqual({
      ok: false,
      error: "The 2AR is the aff's last speech, so there's nowhere to extend it."
    })
  })
})

describe('pendingTargets', () => {
  it('maps each pending card to its next same-side speech cell', () => {
    const rows: Row[] = [
      { '1NC': 'Card A', src: { '1NC': src('a') } },
      { '2NC': 'Card B', src: { '2NC': src('b') } },
      { '2NR': 'Last speech', src: { '2NR': src('c') } }
    ]
    const targets = pendingTargets(rows, NEG, new Set(['a', 'b', 'c']))
    expect(targets).toEqual(new Set([`0,${NEG.indexOf('2NC')}`, `1,${NEG.indexOf('2NR')}`]))
  })

  it('returns an empty set when nothing is pending or the card was deleted', () => {
    const rows: Row[] = [{ '1NC': 'Card A', src: { '1NC': src('a') } }]
    expect(pendingTargets(rows, NEG, new Set())).toEqual(new Set())
    expect(pendingTargets(rows, NEG, new Set(['gone']))).toEqual(new Set())
  })
})

describe('extendingLabel', () => {
  it('returns null when idle', () => {
    expect(extendingLabel([])).toBeNull()
  })

  it('names the cite and destination speech for a single card, falling back when uncited', () => {
    expect(extendingLabel([{ cite: 'Dagaev 25', to: '2NC' }])).toBe('Extending Dagaev 25 → 2NC…')
    expect(extendingLabel([{ cite: '', to: '2NR' }])).toBe('Extending card → 2NR…')
  })

  it('shows a count when several cards are extending at once', () => {
    expect(
      extendingLabel([
        { cite: 'Dagaev 25', to: '2NC' },
        { cite: 'Talmadge 25', to: '2NC' }
      ])
    ).toBe('Extending 2 cards…')
  })
})

import { describe, expect, it } from 'vitest'
import { cardRequest, extendingLabel, noCardMessage } from './extendCard'
import type { CellSource } from './flows'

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

describe('extendingLabel', () => {
  it('returns null when idle', () => {
    expect(extendingLabel([])).toBeNull()
  })

  it('names the cite for a single card, falling back when uncited', () => {
    expect(extendingLabel([{ cite: 'Dagaev 25' }])).toBe('Extending Dagaev 25…')
    expect(extendingLabel([{ cite: '' }])).toBe('Extending card…')
  })

  it('shows a count when several cards are extending at once', () => {
    expect(extendingLabel([{ cite: 'Dagaev 25' }, { cite: 'Talmadge 25' }])).toBe('Extending 2 cards…')
  })
})

import { describe, expect, it } from 'vitest'
import { cardRequest, extendCardAction, extendingLabel, noCardMessage } from './extendCard'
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

describe('extendCardAction', () => {
  it('silently ignores regular text, empty cells, CardMirror headers, and analytics', () => {
    expect(extendCardAction('', undefined, false)).toEqual({ kind: 'ignore' })
    expect(extendCardAction('Regular flowed text', undefined, false)).toEqual({ kind: 'ignore' })
    expect(extendCardAction('AT: Cap K', { token: 'h', heading: true }, false)).toEqual({ kind: 'ignore' })
    expect(extendCardAction('AT: Cap K', { token: 'h', heading: true }, true)).toEqual({ kind: 'ignore' })
    expect(extendCardAction('No link', { token: 'a' }, false)).toEqual({ kind: 'ignore' })
    expect(extendCardAction('No link', { token: 'a' }, true)).toEqual({ kind: 'ignore' })
  })

  it('explains how to resend when a cited card arrived without its evidence', () => {
    expect(extendCardAction('Tag\nDagaev 25', { token: 't', cites: [1] }, false)).toEqual({
      kind: 'notice',
      message: noCardMessage(false)
    })
    expect(extendCardAction('Tag\nDagaev 25', { token: 't', cites: [1] }, true)).toEqual({
      kind: 'notice',
      message: noCardMessage(true)
    })
  })

  it('returns an extend request for a card with evidence', () => {
    expect(extendCardAction('No RCA in the Arctic.\nDagaev 25', src('t'), false)).toEqual({
      kind: 'extend',
      request: {
        tag: 'No RCA in the Arctic.',
        cite: 'Dagaev 25',
        body: card.body,
        highlighted: 'unilateral'
      }
    })
  })
})

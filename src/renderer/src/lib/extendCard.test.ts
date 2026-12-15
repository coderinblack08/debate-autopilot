import { describe, expect, it } from 'vitest'
import { cardRequest, extendCardAction, extendingLabel, nextStalePlugin, noCardMessage } from './extendCard'
import { parseFlowRequest } from './cardmirror'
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
  it('tailors the message to stale plugin, missing CardMirror body, backfill, and docx sources', () => {
    expect(noCardMessage(true)).toMatch(/older Autopilot plugin.*Load cardmirror-plugin\/plugin\.js again/)
    expect(noCardMessage(false)).toMatch(/Reload the Autopilot plugin.*attach its \.docx blockfile/)
    expect(noCardMessage({ stalePlugin: false, triedDocx: true })).toMatch(/attached blockfile/)
    expect(noCardMessage({ stalePlugin: false, source: { token: 'backfill:1', title: '1NC' } })).toBe(
      'No evidence was found under this card in “1NC”.'
    )
    expect(noCardMessage({ stalePlugin: false, source: { token: 'docx:/a.docx#0', title: 'Cap K' } })).toBe(
      'No evidence was found under this card in “Cap K”.'
    )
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

  it('explains how to fix a cited card without evidence, and handles cite-only cells and docx fallbacks', () => {
    expect(extendCardAction('Tag\nDagaev 25', { token: 't', cites: [1] }, false)).toEqual({
      kind: 'notice',
      message: noCardMessage(false)
    })
    expect(extendCardAction('Tag\nDagaev 25', { token: 't', cites: [1] }, true)).toEqual({
      kind: 'notice',
      message: noCardMessage(true)
    })
    expect(extendCardAction('Dagaev 25', { token: 't', cites: [0] }, false)).toEqual({
      kind: 'notice',
      message: 'This cell only has a cite, not a card tag to extend.'
    })
    expect(extendCardAction('Tag\nDagaev 25', { token: 't', cites: [1] }, false, '/blocks/da.docx')).toEqual({
      kind: 'lookup',
      docPath: '/blocks/da.docx',
      tag: 'Tag',
      cite: 'Dagaev 25'
    })
    // Backfilled cards don't fall back to an unrelated flow blockfile attachment.
    expect(
      extendCardAction('Tag\nDagaev 25', { token: 'backfill:1', title: '1AC', cites: [1] }, false, '/blocks/da.docx')
    ).toEqual({
      kind: 'notice',
      message: 'No evidence was found under this card in “1AC”.'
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

describe('nextStalePlugin', () => {
  it('remembers a stale plugin across non-tag sends until a current plugin sends', () => {
    const oldTag = parseFlowRequest({ items: [{ kind: 'tag', text: 'Tag' }] })!
    const oldAnalytic = parseFlowRequest({ items: [{ kind: 'analytic', text: 'No link' }] })!
    const currentAnalytic = parseFlowRequest({ items: [{ kind: 'analytic', text: 'No link' }], cards: true })!

    expect(nextStalePlugin(false, oldAnalytic)).toBe(false)
    expect(nextStalePlugin(false, oldTag)).toBe(true)
    expect(nextStalePlugin(true, oldAnalytic)).toBe(true)
    expect(nextStalePlugin(true, currentAnalytic)).toBe(false)
  })
})

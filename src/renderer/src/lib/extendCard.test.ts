import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import { fail, ok } from '../../../shared/document'
import { parseDocxCard } from '../../../shared/docx'
import {
  cardRequest,
  executeCardExtension,
  extendCardAction,
  extendingLabel,
  nextStalePlugin,
  noCardMessage
} from './extendCard'
import { layoutFlow, parseFlowRequest } from './cardmirror'
import { speechesFor, type CellSource } from './flows'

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
    expect(noCardMessage({ stalePlugin: true })).toMatch(/older Autopilot plugin.*Load cardmirror-plugin\/plugin\.js again/)
    expect(noCardMessage({ stalePlugin: false })).toMatch(/Reload the Autopilot plugin.*attach its \.docx blockfile/)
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
      message: noCardMessage({ stalePlugin: false })
    })
    expect(extendCardAction('Tag\nDagaev 25', { token: 't', cites: [1] }, true)).toEqual({
      kind: 'notice',
      message: noCardMessage({ stalePlugin: true })
    })
    expect(extendCardAction('Dagaev 25', { token: 't', cites: [0] }, false)).toEqual({
      kind: 'notice',
      message: 'This cell only has a cite, not a card tag to extend.'
    })
    expect(extendCardAction('Tag\nDagaev 25', { token: 't', cites: [1] }, false, '/blocks/da.docx')).toEqual({
      kind: 'lookup',
      docPath: '/blocks/da.docx',
      tag: 'Tag',
      lookupTag: 'Tag',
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

  it('resolves a folded tag + undertag + cite cell through to parseDocxCard', async () => {
    const req = parseFlowRequest({
      mode: 'column',
      docTitle: 'DA',
      cards: true,
      items: [
        { kind: 'tag', text: 'Perm severs the plan.', source: 'cmsrc1.tag' },
        { kind: 'undertag', text: 'Empirical proof below', source: 'cmsrc1.ut' },
        { kind: 'cite', text: 'Smith 24', source: 'cmsrc1.cite' }
      ]
    })!
    const placed = layoutFlow(req, { r: 0, c: 0 }, [], speechesFor('neg'))
    const cell = placed.changes[0]!
    const action = extendCardAction(cell.value, cell.src ?? undefined, false, '/blocks/da.docx')
    expect(action).toEqual({
      kind: 'lookup',
      docPath: '/blocks/da.docx',
      tag: 'Perm severs the plan. Empirical proof below',
      lookupTag: 'Perm severs the plan.\nEmpirical proof below',
      cite: 'Smith 24'
    })

    // Build a realistic .docx where the undertag sits in its own paragraph between Heading 4 and the cite.
    const zip = new JSZip()
    zip.file(
      'word/styles.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/></w:style>
  <w:style w:type="paragraph" w:styleId="Undertag"><w:name w:val="Undertag"/></w:style>
</w:styles>`
    )
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
  <w:p><w:pPr><w:pStyle w:val="Heading4"/></w:pPr><w:r><w:t>Perm severs the plan.</w:t></w:r></w:p>
  <w:p><w:pPr><w:pStyle w:val="Undertag"/></w:pPr><w:r><w:t>Empirical proof below</w:t></w:r></w:p>
  <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Smith 24</w:t></w:r><w:r><w:t> — details</w:t></w:r></w:p>
  <w:p><w:r><w:t>Evidence recovered from blockfile.</w:t></w:r></w:p>
</w:body></w:document>`
    )
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    const found = await parseDocxCard(bytes, (action as Extract<typeof action, { kind: 'lookup' }>).lookupTag, 'Smith 24')
    expect(found).toEqual({ body: 'Evidence recovered from blockfile.' })
    // Even without passing a cite, the cite line is stripped instead of leaking into the body.
    expect(await parseDocxCard(bytes, (action as Extract<typeof action, { kind: 'lookup' }>).lookupTag)).toEqual({
      body: 'Evidence recovered from blockfile.'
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

describe('executeCardExtension', () => {
  const lookupAction = {
    kind: 'lookup' as const,
    docPath: '/blocks/da.docx',
    tag: 'Tag Undertag',
    lookupTag: 'Tag\nUndertag',
    cite: 'Smith 24'
  }

  it('looks up card evidence from the attached docx, extends it, and copies to clipboard', async () => {
    const readCard = vi.fn(async () => ok({ body: 'Warrant text.', highlighted: 'Warrant' }))
    const extend = vi.fn(async () => ({ ok: true as const, data: { text: "Warrant holds ---that's Smith" } }))
    const writeClipboard = vi.fn(async () => {})

    const notice = await executeCardExtension(
      lookupAction,
      { source: { token: 'cmsrc1.t', cites: [2] }, stalePlugin: false },
      { readCard, extend, writeClipboard }
    )

    expect(readCard).toHaveBeenCalledWith('/blocks/da.docx', 'Tag\nUndertag', 'Smith 24')
    expect(extend).toHaveBeenCalledWith({
      tag: 'Tag Undertag',
      cite: 'Smith 24',
      body: 'Warrant text.',
      highlighted: 'Warrant'
    })
    expect(writeClipboard).toHaveBeenCalledWith("Warrant holds ---that's Smith")
    expect(notice).toBe('Extension saved to clipboard.')
  })

  it('returns the triedDocx notice when the card is not found in the attached blockfile', async () => {
    const extend = vi.fn()
    const notice = await executeCardExtension(
      lookupAction,
      { source: { token: 'cmsrc1.t', cites: [2] }, stalePlugin: false },
      {
        readCard: async () => ok(null),
        extend,
        writeClipboard: async () => {}
      }
    )

    expect(extend).not.toHaveBeenCalled()
    expect(notice).toBe(noCardMessage({ stalePlugin: false, source: { token: 'cmsrc1.t', cites: [2] }, triedDocx: true }))
  })

  it('falls back to noCardMessage when an opportunistic blockfile read fails for a CardMirror card, but surfaces errors for docx-sourced cells', async () => {
    const cmNotice = await executeCardExtension(
      lookupAction,
      { source: { token: 'cmsrc1.t', cites: [2] }, stalePlugin: false },
      {
        readCard: async () => fail('File was moved'),
        extend: vi.fn(),
        writeClipboard: async () => {}
      }
    )
    expect(cmNotice).toBe(noCardMessage({ stalePlugin: false, source: { token: 'cmsrc1.t', cites: [2] }, triedDocx: false }))

    const docxNotice = await executeCardExtension(
      lookupAction,
      { source: { token: 'docx:/blocks/da.docx#0', docPath: '/blocks/da.docx', cites: [2] }, stalePlugin: false },
      {
        readCard: async () => fail('File was moved'),
        extend: vi.fn(),
        writeClipboard: async () => {}
      }
    )
    expect(docxNotice).toBe('File was moved')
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

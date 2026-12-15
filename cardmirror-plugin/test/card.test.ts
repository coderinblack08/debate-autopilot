// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { activeEditor, createCardReader, headerAtCursor, readCard } from '../src/card'
import { definition } from '../src/plugin'

// The markup CardMirror renders for a document, trimmed to the classes the reader uses.
const DOC = `
  <div class="ProseMirror" id="editor">
    <h1 class="pmd-pocket" data-id="p1">Disads</h1>
    <h2 class="pmd-hat" data-id="h1">Politics</h2>
    <h3 class="pmd-block" data-id="b1">AT: <strong>RCA</strong></h3>
    <div class="pmd-card">
      <p class="pmd-tag" data-id="t1">No RCA in the   Arctic.</p>
      <p class="pmd-cite-para"><span class="pmd-cite">Dagaev ’25</span> [Andrei Dagaev; Carnegie]</p>
      <p class="pmd-card-body">Russia wants <span class="pmd-highlight">unilateral development</span> of the Arctic.</p>
      <p class="pmd-card-body">China <span class="pmd-highlight">seeks multilateralism</span>.</p>
    </div>
    <p class="pmd-tag" data-id="t2">No bioterror.</p>
    <p class="pmd-cite-para">Cross ’21</p>
    <p class="pmd-card-body">The threat never materialized.</p>
    <p class="pmd-analytic" data-id="a1">They have no warrant.</p>
    <p class="pmd-card-body">Not part of Cross.</p>
  </div>`

beforeEach(() => {
  document.body.innerHTML = DOC
  document.getSelection()?.removeAllRanges()
})

describe('readCard', () => {
  it('reads the body paragraphs of a wrapped card, with the highlighted words in order', () => {
    expect(readCard(document, 'No RCA in the Arctic.')).toEqual({
      body: 'Russia wants unilateral development of the Arctic.\nChina seeks multilateralism.',
      highlighted: 'unilateral development seeks multilateralism'
    })
  })

  it('falls back to the paragraphs after an unwrapped tag, stopping at the next heading', () => {
    expect(readCard(document, 'No bioterror.')).toEqual({ body: 'The threat never materialized.' })
  })

  it('finds nothing for a tag that is not in the document, or a tag with no body', () => {
    expect(readCard(document, 'Something else')).toBeNull()
    document.body.innerHTML = '<p class="pmd-tag">Lonely tag</p><p class="pmd-tag">Next</p>'
    expect(readCard(document, 'Lonely tag')).toBeNull()
    document.body.innerHTML = '<p class="pmd-tag">Cite only</p><p class="pmd-cite-para">Smith 24</p><p class="pmd-tag">Next</p>'
    expect(readCard(document, 'Cite only')).toBeNull()
  })

  it('matches tags with UI widgets (including svg), smart quotes, zero-width chars, and <br> line breaks', () => {
    document.body.innerHTML = `
      <div class="ProseMirror">
        <div class="pmd-card">
          <p class="pmd-tag"><svg><title>collapse</title></svg><span contenteditable="false">▾</span>Don’t\u200B break<br>the link</p>
          <p class="pmd-cite-para"><span class="pmd-cite">Lee 25</span></p>
          <p class="pmd-card-body">Line one<br>line two.</p>
        </div>
      </div>`
    expect(readCard(document, "Don't break\nthe link")).toEqual({
      body: 'Line one line two.'
    })
  })

  it('falls back to plain paragraphs and <mark> highlights when .pmd-card-body is absent', () => {
    document.body.innerHTML = `
      <div class="ProseMirror">
        <div class="pmd-card">
          <p class="pmd-tag">Unclassed card</p>
          <p class="pmd-cite-para"><span class="pmd-cite">Kim 24</span> [Prof]</p>
          <p>First <mark>warrant</mark> paragraph.</p>
          <p>Second paragraph.</p>
        </div>
        <p class="pmd-tag">Unwrapped unclassed</p>
        <p><span class="pmd-cite">Patel 23</span> [Bio]</p>
        <p>Unwrapped evidence.</p>
        <h3>Next block</h3>
        <p>Should not be included.</p>
      </div>`
    expect(readCard(document, 'Unclassed card')).toEqual({
      body: 'First warrant paragraph.\nSecond paragraph.',
      highlighted: 'warrant'
    })
    expect(readCard(document, 'Unwrapped unclassed')).toEqual({
      body: 'Unwrapped evidence.'
    })
  })

  it('clips oversized card bodies to 50,000 chars instead of dropping them', () => {
    const big = 'a'.repeat(55_000)
    document.body.innerHTML = `<div class="pmd-card"><p class="pmd-tag">Long card</p><p class="pmd-card-body">${big}</p></div>`
    const card = readCard(document, 'Long card')
    expect(card?.body).toHaveLength(50_000)
  })
})

describe('createCardReader', () => {
  it('starts from the current selection so duplicate tags read the right card and advance in order', () => {
    document.body.innerHTML = `
      <div class="ProseMirror">
        <p class="pmd-tag">Uniqueness</p>
        <p class="pmd-tag">Other</p>
        <h3 class="pmd-block">Block 2</h3>
        <div class="pmd-card">
          <p class="pmd-tag">Uniqueness</p>
          <p class="pmd-cite-para">First 24</p>
          <p class="pmd-card-body">First real evidence.</p>
        </div>
        <div class="pmd-card">
          <p class="pmd-tag">Uniqueness</p>
          <p class="pmd-cite-para">Second 25</p>
          <p class="pmd-card-body">Second real evidence.</p>
        </div>
      </div>`

    // Cursor sitting on Block 2 skips the empty "Uniqueness" stub above it.
    document.getSelection()!.collapse(document.querySelector('.pmd-block')!.firstChild!, 1)
    const reader = createCardReader(document)
    expect(reader('Uniqueness')).toEqual({ body: 'First real evidence.' })
    expect(reader('Uniqueness')).toEqual({ body: 'Second real evidence.' })

    // Cursor directly inside the second card reads that card, not the first one.
    const bodies = document.querySelectorAll('.pmd-card-body')
    document.getSelection()!.collapse(bodies[1]!.firstChild!, 2)
    const secondOnly = createCardReader(document)
    expect(secondOnly('Uniqueness')).toEqual({ body: 'Second real evidence.' })
  })

  it('does not leak evidence from another open editor when the active editor lacks the tag', () => {
    document.body.innerHTML = `
      <div class="ProseMirror" id="other-doc">
        <div class="pmd-card">
          <p class="pmd-tag">Extinction outweighs</p>
          <p class="pmd-card-body">Evidence from an unrelated document.</p>
        </div>
      </div>
      <div class="ProseMirror" id="active-doc">
        <p class="pmd-tag">Different tag</p>
      </div>`

    document.getSelection()!.collapse(document.querySelector('#active-doc .pmd-tag')!.firstChild!, 1)
    const reader = createCardReader(document)
    expect(reader('Extinction outweighs')).toBeNull()
  })
})

describe('activeEditor', () => {
  it('scopes to the editor holding the selection, else the whole document', () => {
    expect(activeEditor(document)).toBe(document)
    const text = document.querySelector('.pmd-card-body')!.firstChild!
    document.getSelection()!.collapse(text, 2)
    expect(activeEditor(document)).toBe(document.getElementById('editor'))
  })
})

describe('headerAtCursor', () => {
  it('reports the heading kind when a collapsed cursor sits on a pocket, hat or block', () => {
    expect(headerAtCursor(document)).toBeNull()

    document.getSelection()!.collapse(document.querySelector('.pmd-pocket')!.firstChild!, 2)
    expect(headerAtCursor(document)).toBe('pocket')

    document.getSelection()!.collapse(document.querySelector('.pmd-hat')!.firstChild!, 1)
    expect(headerAtCursor(document)).toBe('hat')

    // Works inside inline formatting and when anchored on the heading element itself.
    document.getSelection()!.collapse(document.querySelector('.pmd-block strong')!.firstChild!, 1)
    expect(headerAtCursor(document)).toBe('block')
    document.getSelection()!.collapse(document.querySelector('.pmd-block')!, 0)
    expect(headerAtCursor(document)).toBe('block')
  })

  it('returns null on tags, cites, card bodies and analytics', () => {
    for (const selector of ['.pmd-tag', '.pmd-cite-para', '.pmd-card-body', '.pmd-analytic']) {
      document.getSelection()!.collapse(document.querySelector(selector)!.firstChild!, 0)
      expect(headerAtCursor(document)).toBeNull()
    }
  })

  it('returns null for a non-collapsed range selection, even starting on a header', () => {
    const range = document.createRange()
    range.setStart(document.querySelector('.pmd-block')!.firstChild!, 0)
    range.setEnd(document.querySelector('.pmd-tag')!.firstChild!, 5)
    const sel = document.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    expect(headerAtCursor(document)).toBeNull()
  })
})

describe('send on a header', () => {
  const sectionExtract: ExtractResult = {
    ok: true,
    docId: 'doc-1',
    docTitle: 'RCA',
    items: [
      { kind: 'block', text: 'AT: RCA', source: 'cmsrc1.block' },
      { kind: 'tag', text: 'No RCA in the Arctic.', source: 'cmsrc1.tag' },
      { kind: 'cite', text: 'Dagaev ’25', source: 'cmsrc1.cite' }
    ]
  }

  function runSend(extract: ExtractResult) {
    const posts: unknown[] = []
    const api: CardMirrorPluginApi = {
      appVersion: '1.19.0',
      extractSelection: () => extract,
      flowPost: async (_appId, _route, body) => {
        posts.push(body)
        return { ok: true, status: 200, body: { ok: true, sheet: 'Off 1', written: 1 } }
      },
      showToast: () => {},
      settings: { get: (key) => definition.settings?.find((s) => s.key === key)?.default }
    }
    const sendCmd = definition.commands.find((c) => c.id === 'cardmirror-autopilot.send')!
    return Promise.resolve(sendCmd.run(api)).then(() => posts[0] as { items: { kind: string; text: string }[] })
  }

  it('sends only the header as a top-level cell when the cursor is collapsed on a block header, keeping its children for Cmd+O expansion', async () => {
    document.getSelection()!.collapse(document.querySelector('.pmd-block')!.firstChild!, 1)
    const body = await runSend(sectionExtract)
    expect(body.items).toEqual([
      {
        kind: 'block',
        text: 'AT: RCA',
        source: 'cmsrc1.block',
        key: 'doc-1|at: rca',
        children: [
          {
            kind: 'tag',
            text: 'No RCA in the Arctic.',
            source: 'cmsrc1.tag',
            key: 'doc-1|no rca in the arctic.',
            card: {
              body: 'Russia wants unilateral development of the Arctic.\nChina seeks multilateralism.',
              highlighted: 'unilateral development seeks multilateralism'
            }
          },
          { kind: 'cite', text: 'Dagaev ’25', source: 'cmsrc1.cite', key: 'doc-1|dagaev ’25' }
        ]
      }
    ])
  })

  it('sends the full selection when the user explicitly selects from a header across cards', async () => {
    const range = document.createRange()
    range.setStart(document.querySelector('.pmd-block')!.firstChild!, 0)
    range.setEnd(document.querySelector('.pmd-tag')!.firstChild!, 6)
    const sel = document.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    const body = await runSend(sectionExtract)
    expect(body.items.map((item) => item.kind)).toEqual(['block', 'tag', 'cite'])
  })

  it('still sends tag and cite when the cursor is on a card tag', async () => {
    document.getSelection()!.collapse(document.querySelector('.pmd-tag')!.firstChild!, 2)
    const cardExtract: ExtractResult = {
      ...sectionExtract,
      items: sectionExtract.items.slice(1)
    }
    const body = await runSend(cardExtract)
    expect(body.items.map((item) => item.kind)).toEqual(['tag', 'cite'])
  })

  it('warns in the toast when a cited card had no readable evidence in the editor', async () => {
    document.body.innerHTML = '<div class="ProseMirror"><p class="pmd-tag">Empty card</p><p class="pmd-cite-para">Smith 24</p></div>'
    document.getSelection()!.collapse(document.querySelector('.pmd-tag')!.firstChild!, 1)
    const toasts: string[] = []
    const api: CardMirrorPluginApi = {
      appVersion: '1.19.0',
      extractSelection: () => ({
        ok: true,
        docId: 'doc-1',
        docTitle: 'Test',
        items: [
          { kind: 'tag', text: 'Empty card', source: 'cmsrc1.t' },
          { kind: 'cite', text: 'Smith 24', source: 'cmsrc1.c' }
        ]
      }),
      flowPost: async () => ({ ok: true, status: 200, body: { ok: true, sheet: 'Off 1', written: 1 } }),
      showToast: (msg) => void toasts.push(msg),
      settings: { get: (key) => definition.settings?.find((s) => s.key === key)?.default }
    }
    const sendCmd = definition.commands.find((c) => c.id === 'cardmirror-autopilot.send')!
    await sendCmd.run(api)
    expect(toasts).toEqual(['Sent 1 cell to Off 1 (1 card had no readable evidence for ⌘E).'])
  })
})

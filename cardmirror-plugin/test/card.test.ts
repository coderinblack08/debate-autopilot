// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { activeEditor, readCard } from '../src/card'

// The markup CardMirror renders for a document, trimmed to the classes the reader uses.
const DOC = `
  <div class="ProseMirror" id="editor">
    <div class="pmd-block" data-id="b1">AT: RCA</div>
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

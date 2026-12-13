import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { parseSpeechDocx } from './docx'

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:pPr><w:outlineLvl w:val="0"/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:pPr><w:outlineLvl w:val="1"/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:pPr><w:outlineLvl w:val="2"/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading4">
    <w:name w:val="heading 4"/>
    <w:pPr><w:outlineLvl w:val="3"/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Analytic">
    <w:name w:val="Analytic"/>
    <w:pPr><w:outlineLvl w:val="3"/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Cite">
    <w:name w:val="Cite"/>
  </w:style>
  <w:style w:type="character" w:styleId="Style13ptBold">
    <w:name w:val="Style 13pt Bold"/>
    <w:rPr><w:b/></w:rPr>
  </w:style>
</w:styles>`

async function makeDocx(bodyXml: string, stylesXml: string | null = STYLES_XML): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyXml}<w:sectPr/></w:body>
</w:document>`
  )
  if (stylesXml !== null) zip.file('word/styles.xml', stylesXml)
  return zip.generateAsync({ type: 'uint8array' })
}

const p = (style: string | null, runs: string) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${runs}</w:p>`

const r = (text: string, opts?: { bold?: boolean; hl?: string; shd?: string; rStyle?: string }) => {
  const props = [
    opts?.rStyle ? `<w:rStyle w:val="${opts.rStyle}"/>` : '',
    opts?.bold ? '<w:b/>' : '',
    opts?.hl ? `<w:highlight w:val="${opts.hl}"/>` : '',
    opts?.shd ? `<w:shd w:val="clear" w:fill="${opts.shd}"/>` : ''
  ].join('')
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
}

describe('parseSpeechDocx', () => {
  it('reads a speech into an outline of headings, cards with cites and evidence, and analytics', async () => {
    const bytes = await makeDocx(
      [
        p('Heading1', r('Wake R4 1NC')),
        p('Heading3', r('1NC')),
        p(null, r('Topicality')),
        p('Analytic', r('A. Interpretation - resolved means federal action')),
        p('Heading4', r('Limits are key to fairness')),
        p(null, r('Smith 24', { bold: true }) + r(' [John Smith, Prof of Debate, 2024]')),
        p(null, r('Unchecked aff ground ') + r('destroys negative preparation', { hl: 'yellow' }) + r(' in every round.')),
        p('Heading2', r('Politics DA')),
        p('Heading3', r('Uniqueness')),
        p('Heading4', r('Bill passes now')),
        p(null, r('Okafor', { rStyle: 'Style13ptBold' }) + r(' 25', { rStyle: 'Style13ptBold' }) + r(' (Politico, Jan 2025)')),
        p(null, r('Leadership has ') + r('locked down the votes', { hl: 'yellow' }) + r(' for passage.')),
        p('Heading4', r('Plan drains political capital')),
        p('Cite', r('Jones 24 [Political Science Quarterly]')),
        p(null, r('Controversial mandates trigger immediate backlash.')),
        p('Heading4', r('Vote neg for precision'))
      ].join('')
    )

    const res = await parseSpeechDocx('1NC vs Wake.docx', bytes)
    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.value.docTitle).toBe('1NC vs Wake')
    expect(res.value.blocks).toEqual([
      { kind: 'heading', level: 1, text: 'Wake R4 1NC' },
      { kind: 'heading', level: 3, text: '1NC' },
      { kind: 'analytic', text: 'Topicality' },
      { kind: 'analytic', text: 'A. Interpretation - resolved means federal action' },
      {
        kind: 'card',
        tag: 'Limits are key to fairness',
        cite: 'Smith 24',
        card: {
          body: 'Unchecked aff ground destroys negative preparation in every round.',
          highlighted: 'destroys negative preparation'
        }
      },
      { kind: 'heading', level: 2, text: 'Politics DA' },
      { kind: 'heading', level: 3, text: 'Uniqueness' },
      {
        kind: 'card',
        tag: 'Bill passes now',
        cite: 'Okafor 25',
        card: { body: 'Leadership has locked down the votes for passage.', highlighted: 'locked down the votes' }
      },
      {
        kind: 'card',
        tag: 'Plan drains political capital',
        cite: 'Jones 24',
        card: { body: 'Controversial mandates trigger immediate backlash.' }
      },
      // A tag with nothing under it is an analytic.
      { kind: 'analytic', text: 'Vote neg for precision' }
    ])
  })

  it('ends a card at a CardMirror Analytic paragraph', async () => {
    const bytes = await makeDocx(
      [
        p('Heading4', r('States solve federalism')),
        p(null, r('Patel 24', { bold: true }) + r(' [Law Review]')),
        p(null, r('State experimentation produces better policy.')),
        p('Analytic', r('Perm fails because federal preemption crowds out state labs'))
      ].join('')
    )

    const res = await parseSpeechDocx('states.docx', bytes)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.value.blocks).toEqual([
      { kind: 'card', tag: 'States solve federalism', cite: 'Patel 24', card: { body: 'State experimentation produces better policy.' } },
      { kind: 'analytic', text: 'Perm fails because federal preemption crowds out state labs' }
    ])
  })

  it('falls back to run shading for highlights and strips tracked deletions', async () => {
    const bytes = await makeDocx(
      [
        p('Heading4', r('Capitalism causes extinction')),
        p(null, r('Marx 1867', { bold: true })),
        `<w:p>${r('Crisis is ')}<w:del>${r('avoidable')}</w:del>${r('inevitable', { shd: 'FFFF00' })}${r(' under capital.')}</w:p>`
      ].join('')
    )

    const res = await parseSpeechDocx('cap.docx', bytes)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.value.blocks).toEqual([
      {
        kind: 'card',
        tag: 'Capitalism causes extinction',
        cite: 'Marx 1867',
        card: { body: 'Crisis is inevitable under capital.', highlighted: 'inevitable' }
      }
    ])
  })

  it('rejects empty, corrupt, or content-less files', async () => {
    expect((await parseSpeechDocx('empty.docx', new Uint8Array())).ok).toBe(false)
    expect((await parseSpeechDocx('junk.docx', new TextEncoder().encode('not a zip'))).ok).toBe(false)
    expect((await parseSpeechDocx('blank.docx', await makeDocx(''))).ok).toBe(false)
    expect((await parseSpeechDocx('headings.docx', await makeDocx(p('Heading1', r('Only a title'))))).ok).toBe(false)
  })
})

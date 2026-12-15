import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import {
  buildSpeechDocx,
  findJumpTokenInDocx,
  parseDocx,
  parseDocxBlockItems,
  parseDocxBlockSummary,
  parseDocxCard
} from './docx'
import { extractParagraphText, splitChildElements } from './ooxml'

/** Helper to construct a realistic Verbatim / CardMirror .docx file in memory. */
async function makeDocx(
  bodyXml: string,
  opts?: { stylesXml?: string; relsXml?: string; customXml?: string }
): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`
  )
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  )
  zip.file(
    'word/_rels/document.xml.rels',
    opts?.relsXml ??
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  )
  zip.file(
    'word/styles.xml',
    opts?.stylesXml ??
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:pPr><w:outlineLvl w:val="3"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="CustomBlock"><w:name w:val="My Block"/><w:basedOn w:val="Heading3"/></w:style>
</w:styles>`
  )
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyXml}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>
  </w:body>
</w:document>`
  )
  if (opts?.customXml) zip.file('docProps/custom.xml', opts.customXml)
  return zip.generateAsync({ type: 'uint8array' })
}

const p = (style: string | null, text: string) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`

describe('splitBodyElements & extractParagraphText', () => {
  it('splits nested tables, paragraphs, and self-closing elements without mangling XML', () => {
    const inner = `<w:p><w:r><w:t>Hello &amp; world</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:bookmarkStart w:id="0" w:name="b"/><w:sectPr/>`
    const els = splitChildElements(inner)
    expect(els.map((e) => e.tagName)).toEqual(['w:p', 'w:tbl', 'w:bookmarkStart', 'w:sectPr'])
    expect(extractParagraphText(els[0].raw)).toBe('Hello & world')
  })

  it('ignores tracked deletions in paragraph text', () => {
    const xml = `<w:p><w:r><w:t>AT: </w:t></w:r><w:del><w:r><w:delText>Old </w:delText></w:r></w:del><w:r><w:t>Perm Do Both</w:t></w:r></w:p>`
    expect(extractParagraphText(xml)).toBe('AT: Perm Do Both')
  })
})

describe('parseDocx', () => {
  it('extracts level 3 blocks with pocket, hat, tags, and exact OOXML slices', async () => {
    const bytes = await makeDocx(
      [
        p('Heading1', 'Politics DA'),
        p('Heading2', 'Perms &amp; Links'),
        p('Heading3', 'AT: Perm Do Both'),
        p('Heading4', 'Perm severs the plan'),
        '<w:p><w:r><w:rPr><w:b/><w:highlight w:val="yellow"/></w:rPr><w:t>Highlighted warrant</w:t></w:r></w:p>',
        p('Heading4', 'Links to the aff alone'),
        p(null, 'Unformatted analytic'),
        p('CustomBlock', 'AT: No Link'),
        p(null, 'They do not answer our link evidence.'),
        p('Heading2', 'Impact Defense'),
        p('Heading3', 'AT: Impact Turn Econ'),
        p('Heading4', 'Growth prevents war')
      ].join('')
    )

    const parsed = await parseDocx(bytes)
    expect(parsed.blocks).toHaveLength(3)

    expect(parsed.blocks[0]).toMatchObject({
      index: 0,
      heading: 'AT: Perm Do Both',
      pocket: 'Politics DA',
      hat: 'Perms & Links',
      tags: ['Perm severs the plan', 'Links to the aff alone']
    })
    // Block 0 contains the Heading 3 + both tags + highlighted body + analytic, stopping before CustomBlock.
    expect(parsed.blocks[0].elements).toHaveLength(5)
    expect(parsed.blocks[0].elements[2]).toContain('<w:highlight w:val="yellow"/>')

    expect(parsed.blocks[1]).toMatchObject({
      index: 1,
      heading: 'AT: No Link',
      pocket: 'Politics DA',
      hat: 'Perms & Links'
    })
    expect(parsed.blocks[1].elements).toHaveLength(2)

    expect(parsed.blocks[2]).toMatchObject({
      index: 2,
      heading: 'AT: Impact Turn Econ',
      pocket: 'Politics DA',
      hat: 'Impact Defense',
      tags: ['Growth prevents war']
    })

    const summary = await parseDocxBlockSummary(bytes)
    expect(summary).toHaveLength(3)
    expect('elements' in summary[0]).toBe(false)
  })

  it('recognizes direct outlineLvl="2" paragraphs without a named Heading3 style', async () => {
    const bytes = await makeDocx(
      `<w:p><w:pPr><w:outlineLvl w:val="2"/></w:pPr><w:r><w:t>Direct Outline Block</w:t></w:r></w:p>${p(null, 'Body line')}`
    )
    const parsed = await parseDocx(bytes)
    expect(parsed.blocks).toHaveLength(1)
    expect(parsed.blocks[0].heading).toBe('Direct Outline Block')
    expect(parsed.blocks[0].elements).toHaveLength(2)
  })
})

describe('buildSpeechDocx', () => {
  it('exports typed arguments, lossless spliced blocks, and CardMirror cards in exact row order', async () => {
    const blockfile = await makeDocx(
      [
        p('Heading1', 'CP Blocks'),
        p('Heading3', 'AT: Perm Do Both'),
        p('Heading4', 'Perm severs'),
        '<w:p><w:r><w:rPr><w:u w:val="single"/><w:highlight w:val="cyan"/></w:rPr><w:t>Exact cyan highlight</w:t></w:r></w:p>',
        p('Heading3', 'AT: Dispo Bad'),
        p('Heading4', 'Condo is good'),
        p(null, 'Fairness warrant')
      ].join('')
    )

    const built = await buildSpeechDocx(
      {
        speech: '2NC',
        suggestedName: 'CP - 2NC',
        sections: [
          {
            flowName: 'Advantage CP',
            attachedPath: '/docs/cp.docx',
            items: [
              { kind: 'text', text: 'Overview - extend net benefit' },
              { kind: 'block', docPath: '/docs/cp.docx', blockIndex: 0, heading: 'AT: Perm Do Both' },
              { kind: 'text', text: 'They dropped our solvency deficit' },
              {
                kind: 'cardmirror',
                text: 'Solvency deficit is huge\nSmith 25',
                cites: [1],
                card: {
                  body: 'The counterplan solves the entire case without linking to politics.',
                  highlighted: 'counterplan solves without linking'
                }
              },
              // Manually Cmd+Alt+F'd block heading from the attached file splices losslessly too
              { kind: 'cardmirror', text: 'AT: Dispo Bad', heading: true, attachedPath: '/docs/cp.docx' }
            ]
          }
        ]
      },
      async (path) => (path === '/docs/cp.docx' ? blockfile : null)
    )

    expect(built.itemCount).toBe(5)
    expect(built.missingBlocks).toBe(0)

    const outZip = await JSZip.loadAsync(built.bytes)
    const outDocXml = await outZip.file('word/document.xml')!.async('string')
    const outBodyMatch = outDocXml.match(/<w:body\b[^>]*>([\s\S]*)<\/w:body>/)!
    const texts = splitChildElements(outBodyMatch[1])
      .filter((e) => e.tagName === 'w:p')
      .map((e) => extractParagraphText(e.raw))

    expect(texts).toEqual([
      'Advantage CP — 2NC',
      'Overview - extend net benefit',
      'AT: Perm Do Both',
      'Perm severs',
      'Exact cyan highlight',
      'They dropped our solvency deficit',
      'Solvency deficit is huge',
      'Smith 25',
      'The counterplan solves the entire case without linking to politics.',
      'AT: Dispo Bad',
      'Condo is good',
      'Fairness warrant'
    ])

    // Original cyan highlight and underline survived losslessly.
    expect(outDocXml).toContain('<w:highlight w:val="cyan"/>')
    // CardMirror card received yellow highlight on highlighted words.
    expect(outDocXml).toContain('<w:highlight w:val="yellow"/>')
    // Plain-text cells are styled in CardMirror's Analytic paragraph style, and styles.xml defines it.
    expect(outDocXml).toContain('<w:pStyle w:val="Analytic"/>')
    const outStylesXml = await outZip.file('word/styles.xml')!.async('string')
    expect(outStylesXml).toContain('w:styleId="Analytic"')
    expect(outStylesXml).toContain('<w:name w:val="Analytic"/>')
  })

  it('reuses an existing analytic style from the attached .docx and supports any speech (e.g. 1AR)', async () => {
    const customDoc = await makeDocx(p('Heading3', 'AT: T'), {
      stylesXml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="AnalyticReal"><w:name w:val="Analytic Real"/></w:style>
</w:styles>`
    })

    const built = await buildSpeechDocx(
      {
        speech: '1AR',
        suggestedName: 'T - 1AR',
        sections: [
          {
            flowName: 'T - Subs',
            hat: 'T---Substantial',
            attachedPath: '/t.docx',
            items: [{ kind: 'text', text: 'Extend we meet from 2AC' }]
          }
        ]
      },
      async (path) => (path === '/t.docx' ? customDoc : null)
    )

    const outZip = await JSZip.loadAsync(built.bytes)
    const outDocXml = await outZip.file('word/document.xml')!.async('string')
    expect(outDocXml).toContain('<w:pStyle w:val="Heading2"/>')
    expect(outDocXml).toContain('T---Substantial')
    expect(outDocXml).toContain('<w:pStyle w:val="AnalyticReal"/>')
  })

  it('remaps external hyperlink relationships when combining blocks from two different .docx files', async () => {
    const docA = await makeDocx(
      [
        p('Heading3', 'Block A'),
        '<w:p><w:hyperlink r:id="rId2"><w:r><w:t>Link A</w:t></w:r></w:hyperlink></w:p>'
      ].join(''),
      {
        relsXml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/a" TargetMode="External"/>
</Relationships>`
      }
    )

    const docB = await makeDocx(
      [
        p('Heading3', 'Block B'),
        '<w:p><w:hyperlink r:id="rId2"><w:r><w:t>Link B</w:t></w:r></w:hyperlink></w:p>'
      ].join(''),
      {
        relsXml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/b" TargetMode="External"/>
</Relationships>`
      }
    )

    const files = new Map([
      ['/a.docx', docA],
      ['/b.docx', docB]
    ])
    const built = await buildSpeechDocx(
      {
        speech: '2NC',
        suggestedName: 'Round - 2NC',
        sections: [
          {
            flowName: 'Flow A',
            attachedPath: '/a.docx',
            items: [{ kind: 'block', docPath: '/a.docx', blockIndex: 0, heading: 'Block A' }]
          },
          {
            flowName: 'Flow B',
            attachedPath: '/b.docx',
            items: [{ kind: 'block', docPath: '/b.docx', blockIndex: 0, heading: 'Block B' }]
          }
        ]
      },
      async (path) => files.get(path) ?? null
    )

    const outZip = await JSZip.loadAsync(built.bytes)
    const outDocXml = await outZip.file('word/document.xml')!.async('string')
    const outRelsXml = await outZip.file('word/_rels/document.xml.rels')!.async('string')

    expect(outDocXml).toContain('r:id="rId2"')
    expect(outDocXml).toContain('r:id="rId3"')
    expect(outRelsXml).toContain('Target="https://example.com/a"')
    expect(outRelsXml).toContain('Id="rId3"')
    expect(outRelsXml).toContain('Target="https://example.com/b"')
  })

  it('produces a valid standalone .docx when no blockfile is attached and reports missing blocks cleanly', async () => {
    const built = await buildSpeechDocx(
      {
        speech: '1NR',
        suggestedName: 'DA - 1NR',
        sections: [
          {
            flowName: 'Politics DA',
            items: [
              { kind: 'text', text: 'Extend uniqueness' },
              { kind: 'block', docPath: '/missing.docx', blockIndex: 0, heading: 'AT: Non-Unique' }
            ]
          }
        ]
      },
      async () => null
    )

    expect(built.itemCount).toBe(2)
    expect(built.missingBlocks).toBe(1)

    const parsed = await parseDocx(built.bytes)
    expect(parsed.blocks).toHaveLength(1)
    expect(parsed.blocks[0].heading).toBe('AT: Non-Unique')
  })
})

describe('parseDocxBlockItems', () => {
  it('extracts analytics, cards with cites and highlights, and analytic breaks between cards', async () => {
    const bytes = await makeDocx(
      [
        p('Heading3', 'AT: Perm Do Both'),
        p(null, '1. Perm severs the plan'),
        p('Heading4', 'Perm links to the net benefit'),
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Smith 25</w:t></w:r><w:r><w:t> — Jane Smith, Prof of Law, Harvard, 2025, https://example.com</w:t></w:r></w:p>',
        '<w:p><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>The permutation</w:t></w:r><w:r><w:t> inevitably </w:t></w:r><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>links to politics</w:t></w:r><w:r><w:t> in Congress.</w:t></w:r></w:p>',
        '<w:p><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>Second paragraph evidence.</w:t></w:r></w:p>',
        p('Analytic', '2. Intrinsicness is a voting issue'),
        p('Heading4', 'No solvency deficit'),
        '<w:p><w:r><w:rPr><w:highlight w:val="cyan"/></w:rPr><w:t>Single paragraph card body without cite.</w:t></w:r></w:p>',
        p('Heading3', 'AT: Next Block'),
        p(null, 'Should not leak into block 0')
      ].join(''),
      {
        stylesXml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:pPr><w:outlineLvl w:val="3"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Analytic"><w:name w:val="Analytic"/><w:pPr><w:outlineLvl w:val="3"/></w:pPr></w:style>
</w:styles>`
      }
    )

    const result = await parseDocxBlockItems(bytes, 0, 'AT: Perm Do Both')
    expect(result).toEqual({
      blockIndex: 0,
      heading: 'AT: Perm Do Both',
      items: [
        { text: '1. Perm severs the plan' },
        {
          text: 'Perm links to the net benefit\nSmith 25',
          cites: [1],
          card: {
            body: 'The permutation inevitably links to politics in Congress.\nSecond paragraph evidence.',
            highlighted: 'The permutation links to politics Second paragraph evidence.'
          }
        },
        { text: '2. Intrinsicness is a voting issue' },
        {
          text: 'No solvency deficit',
          card: {
            body: 'Single paragraph card body without cite.',
            highlighted: 'Single paragraph card body without cite.'
          }
        }
      ]
    })
  })

  it('finds a block by heading when its index shifted or is unknown (-1)', async () => {
    const bytes = await makeDocx(
      [p('Heading3', 'AT: First'), p(null, 'One'), p('Heading3', 'AT: Target'), p(null, 'Two')].join('')
    )
    const byMovedIndex = await parseDocxBlockItems(bytes, 0, 'AT: Target')
    expect(byMovedIndex).toEqual({ blockIndex: 1, heading: 'AT: Target', items: [{ text: 'Two' }] })

    const byNameOnly = await parseDocxBlockItems(bytes, -1, 'at: target')
    expect(byNameOnly).toEqual({ blockIndex: 1, heading: 'AT: Target', items: [{ text: 'Two' }] })

    expect(await parseDocxBlockItems(bytes, -1, 'AT: Missing')).toBeNull()
  })

  it('extracts Verbatim Style13ptBold cites (leading, non-leading, split, and highlighted title) and ignores Analytic basedOn Heading4', async () => {
    const verbatimStyles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:pPr><w:outlineLvl w:val="3"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Analytic"><w:name w:val="Analytic"/><w:basedOn w:val="Heading4"/></w:style>
  <w:style w:type="character" w:styleId="Style13ptBold"><w:name w:val="Style 13 pt Bold"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
  <w:style w:type="character" w:styleId="Emphasis"><w:name w:val="Emphasis"/><w:rPr><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`

    const bytes = await makeDocx(
      [
        p('Heading3', 'Solvency---2NC'),
        p('Analytic', 'Group their solvency claims:'),
        p('Heading4', 'Leading character-style cite'),
        '<w:p><w:r><w:rPr><w:rStyle w:val="Style13ptBold"/></w:rPr><w:t>Flynn ’11</w:t></w:r><w:r><w:t> [Sean Flynn; 2011; Professorial Lecturer and Associate Director, Program on Information Justice and Intellectual Property, American University, https://example.com]</w:t></w:r></w:p>',
        '<w:p><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>Card body one.</w:t></w:r></w:p>',
        p('Heading4', 'Non-leading bold cite after first name'),
        '<w:p><w:r><w:t>Dr. Robert D. </w:t></w:r><w:r><w:rPr><w:rStyle w:val="Style13ptBold"/></w:rPr><w:t>Atkinson 25</w:t></w:r><w:r><w:t>, PhD, Founder &amp; President, Information Technology &amp; Innovation Foundation, "We Are in an Industrial War," New York Times, 01/09/2025.</w:t></w:r></w:p>',
        '<w:p><w:r><w:t>Card body two.</w:t></w:r></w:p>',
        p('Heading4', 'Split bold cite across co-authors'),
        '<w:p><w:r><w:t>Jonathan M. </w:t></w:r><w:r><w:rPr><w:rStyle w:val="Style13ptBold"/></w:rPr><w:t>Barnett &amp;</w:t></w:r><w:r><w:t> David J. </w:t></w:r><w:r><w:rPr><w:rStyle w:val="Style13ptBold"/></w:rPr><w:t>Kappos 23</w:t></w:r><w:r><w:t>, JD, MPhil, Professor of Law, University of Southern California, Long Publication Title That Exceeds 120 Characters Easily.</w:t></w:r></w:p>',
        '<w:p><w:r><w:t>Card body three.</w:t></w:r></w:p>',
        p('Heading4', 'Cite with highlighted article title'),
        '<w:p><w:r><w:rPr><w:rStyle w:val="Style13ptBold"/></w:rPr><w:t>Faris ’25</w:t></w:r><w:r><w:t> [David Faris; Newsweek, "</w:t></w:r><w:r><w:rPr><w:rStyle w:val="Emphasis"/><w:highlight w:val="cyan"/></w:rPr><w:t>Highlighted Title</w:t></w:r><w:r><w:t>," https://example.com/long-url-over-120-chars-total-length]</w:t></w:r></w:p>',
        '<w:p><w:r><w:t>Card body four.</w:t></w:r></w:p>',
        p('Heading4', 'Plain-text long cite without bold'),
        '<w:p><w:r><w:t>Feng Chen 23. Associate Professor of Accounting, Department of Management, University of Toronto Mississauga, Very Long Journal Title Exceeding 120 Characters.</w:t></w:r></w:p>',
        '<w:p><w:r><w:t>Card body five.</w:t></w:r></w:p>'
      ].join(''),
      { stylesXml: verbatimStyles }
    )

    // Analytic basedOn Heading4 stays out of parsed.cards, while still appearing in block.tags previews for matching.
    const parsed = await parseDocx(bytes)
    expect(parsed.blocks[0].tags).toEqual([
      'Group their solvency claims:',
      'Leading character-style cite',
      'Non-leading bold cite after first name',
      'Split bold cite across co-authors',
      'Cite with highlighted article title',
      'Plain-text long cite without bold'
    ])
    expect(parsed.cards).toHaveLength(5)

    const result = await parseDocxBlockItems(bytes, 0, 'Solvency---2NC')
    expect(result?.items).toEqual([
      { text: 'Group their solvency claims:' },
      {
        text: 'Leading character-style cite\nFlynn ’11',
        cites: [1],
        card: { body: 'Card body one.', highlighted: 'Card body one.' }
      },
      {
        text: 'Non-leading bold cite after first name\nAtkinson 25',
        cites: [1],
        card: { body: 'Card body two.' }
      },
      {
        text: 'Split bold cite across co-authors\nBarnett & Kappos 23',
        cites: [1],
        card: { body: 'Card body three.' }
      },
      {
        text: 'Cite with highlighted article title\nFaris ’25',
        cites: [1],
        card: { body: 'Card body four.' }
      },
      {
        text: 'Plain-text long cite without bold\nFeng Chen 23',
        cites: [1],
        card: { body: 'Card body five.' }
      }
    ])
  })

  it('builds CardMirror cmsrc1 jump tokens from cmirDocId and pmd-heading bookmarks', async () => {
    const customXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="cmirDocId"><vt:lpwstr>doc-uuid-123</vt:lpwstr></property>
</Properties>`

    const bytes = await makeDocx(
      [
        '<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:bookmarkStart w:id="1" w:name="pmd-heading-block-uuid"/><w:r><w:t>Perm: Do Both---2NC</w:t></w:r></w:p>',
        '<w:p><w:pPr><w:pStyle w:val="Heading4"/></w:pPr><w:bookmarkStart w:id="2" w:name="pmd-heading-card-uuid"/><w:r><w:t>Perm severs the plan.</w:t></w:r></w:p>',
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Smith 25</w:t></w:r><w:r><w:t> — details</w:t></w:r></w:p>',
        '<w:p><w:r><w:t>Card body text.</w:t></w:r></w:p>'
      ].join(''),
      { customXml }
    )

    const decode = (token: string) =>
      JSON.parse(Buffer.from(token.slice('cmsrc1.'.length), 'base64url').toString('utf8'))

    const summary = await parseDocxBlockSummary(bytes, 'CP.docx')
    expect(summary[0].token).toMatch(/^cmsrc1\./)
    expect(decode(summary[0].token!)).toEqual({
      docId: 'doc-uuid-123',
      docTitle: 'CP.docx',
      headingId: 'block-uuid',
      anchor: { quote: 'Perm: Do Both---2NC' }
    })

    const expanded = await parseDocxBlockItems(bytes, 0, 'Perm: Do Both---2NC', 'CP.docx')
    expect(expanded?.items[0].token).toMatch(/^cmsrc1\./)
    expect(decode(expanded!.items[0].token!)).toEqual({
      docId: 'doc-uuid-123',
      docTitle: 'CP.docx',
      headingId: 'card-uuid',
      anchor: { quote: 'Perm severs the plan.' }
    })

    const resolvedBlock = await findJumpTokenInDocx(bytes, 'CP.docx', {
      blockIndex: 0,
      heading: 'Perm: Do Both---2NC'
    })
    expect(resolvedBlock).toBe(summary[0].token)

    const resolvedCard = await findJumpTokenInDocx(bytes, 'CP.docx', {
      text: 'Perm severs the plan.\nSmith 25'
    })
    expect(resolvedCard).toBe(expanded!.items[0].token)
  })
})

describe('parseDocxCard', () => {
  it('reads card evidence and highlights by tag, disambiguating duplicate tags by cite and handling undertag paragraphs', async () => {
    const bytes = await makeDocx(
      [
        p('Heading3', 'AT: Perm'),
        p('Heading4', 'Perm severs the plan.'),
        p('Undertag', 'Sub-tag line'),
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Smith ’24</w:t></w:r><w:r><w:t> — details</w:t></w:r></w:p>',
        '<w:p><w:r><w:t>First </w:t></w:r><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>warrant</w:t></w:r><w:r><w:t>.</w:t></w:r></w:p>',
        p('Heading4', 'Perm severs the plan.'),
        p(null, 'Unstyled undertag'),
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Jones 25</w:t></w:r><w:r><w:t> — details</w:t></w:r></w:p>',
        '<w:p><w:r><w:t>Second warrant.</w:t></w:r></w:p>'
      ].join('')
    )

    expect(await parseDocxCard(bytes, 'Perm severs the plan.', 'Jones 25')).toEqual({
      body: 'Second warrant.'
    })
    // Matches styled undertag paragraph, curly vs straight apostrophe, and never leaks the cite into body.
    expect(await parseDocxCard(bytes, 'Perm severs the plan.\nSub-tag line', 'Smith 24')).toEqual({
      body: 'First warrant.',
      highlighted: 'warrant'
    })
    expect(await parseDocxCard(bytes, 'Perm severs the plan.\nSub-tag line')).toEqual({
      body: 'First warrant.',
      highlighted: 'warrant'
    })
    // Cmd+O block expansion also skips undertag paragraphs and preserves the real cite + body.
    const expanded = await parseDocxBlockItems(bytes, 0, 'AT: Perm')
    expect(expanded?.items).toEqual([
      {
        text: 'Perm severs the plan.\nSmith ’24',
        cites: [1],
        card: { body: 'First warrant.', highlighted: 'warrant' }
      },
      {
        text: 'Perm severs the plan.\nJones 25',
        cites: [1],
        card: { body: 'Second warrant.' }
      }
    ])
    // Rejects same-tag candidates whose extracted cite disagrees instead of returning wrong evidence.
    expect(await parseDocxCard(bytes, 'Perm severs the plan.', 'Dagaev 25')).toBeNull()
    expect(await parseDocxCard(bytes, 'Nonexistent card')).toBeNull()
  })

  it('reads evidence inside tables and nested sdt controls, and clips oversized bodies', async () => {
    const huge = 'x'.repeat(55_000)
    const bytes = await makeDocx(
      [
        p('Heading3', 'AT: Nested'),
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Header layout table cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
        p('Heading4', 'Table card'),
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Lee 25</w:t></w:r></w:p>',
        '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Evidence inside table.</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
        p('Heading4', 'Nested sdt card'),
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Kim 25</w:t></w:r></w:p>',
        '<w:sdt><w:sdtContent><w:p><w:sdt><w:sdtContent><w:r><w:t>Inline sdt </w:t></w:r></w:sdtContent></w:sdt><w:r><w:t>first para.</w:t></w:r></w:p><w:p><w:r><w:t>Second para after inner sdt.</w:t></w:r></w:p></w:sdtContent></w:sdt>',
        p('Heading4', 'Huge card'),
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Big 25</w:t></w:r></w:p>',
        `<w:p><w:r><w:t>${huge}</w:t></w:r></w:p>`
      ].join('')
    )

    expect(await parseDocxCard(bytes, 'Table card', 'Lee 25')).toEqual({
      body: 'Evidence inside table.'
    })
    expect(await parseDocxCard(bytes, 'Nested sdt card', 'Kim 25')).toEqual({
      body: 'Inline sdt first para.\nSecond para after inner sdt.'
    })
    const clipped = await parseDocxCard(bytes, 'Huge card', 'Big 25')
    expect(clipped?.body).toHaveLength(50_000)

    // A layout table before the first tag is skipped on Cmd+O expansion rather than turned into analytics.
    const expanded = await parseDocxBlockItems(bytes, 0, 'AT: Nested')
    expect(expanded?.items.map((item) => item.text)).toEqual([
      'Table card\nLee 25',
      'Nested sdt card\nKim 25',
      'Huge card\nBig 25'
    ])
    expect(expanded?.items[0]?.card).toEqual({ body: 'Evidence inside table.' })
  })

  it('splices original card OOXML on speech export with undertags and disambiguates duplicate generic headings by cite', async () => {
    const bostromBody =
      '<w:p><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>Bostrom original body.</w:t></w:r></w:p>'
    const ordBody =
      '<w:p><w:r><w:rPr><w:b/><w:u w:val="single"/><w:highlight w:val="cyan"/></w:rPr><w:t>Ord lossless original body.</w:t></w:r></w:p>'
    const blockBytes = await makeDocx(
      [
        p('Heading3', 'AT: Impacts'),
        p('Heading4', 'Extinction'),
        p('Undertag', 'Astronomical value'),
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Bostrom 02</w:t></w:r><w:r><w:t> — full bio</w:t></w:r></w:p>',
        bostromBody,
        p('Heading4', 'Extinction'),
        p('Undertag', 'Precipice framing'),
        '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Ord 20</w:t></w:r><w:r><w:t> — full bio</w:t></w:r></w:p>',
        ordBody
      ].join('')
    )

    const built = await buildSpeechDocx(
      {
        speech: '2NC',
        suggestedName: '2NC',
        sections: [
          {
            flowName: 'Impact',
            attachedPath: '/blocks/impacts.docx',
            items: [
              // Matches the second "Extinction" card by cite, not the first one.
              {
                kind: 'cardmirror',
                text: 'Extinction\nPrecipice framing\nOrd 20',
                cites: [2],
                attachedPath: '/blocks/impacts.docx'
              },
              // Cite not present in the blockfile: falls back instead of wrongly splicing Bostrom 02.
              {
                kind: 'cardmirror',
                text: 'Extinction\nOther framing\nDagaev 25',
                cites: [2],
                card: { body: 'Dagaev fallback evidence.' },
                attachedPath: '/blocks/impacts.docx'
              }
            ]
          }
        ]
      },
      async (path) => (path === '/blocks/impacts.docx' ? blockBytes : null)
    )

    const outZip = await JSZip.loadAsync(built.bytes)
    const outDocXml = await outZip.file('word/document.xml')!.async('string')
    expect(outDocXml).toContain('<w:highlight w:val="cyan"/>')
    expect(outDocXml).toContain('Ord lossless original body.')
    expect(outDocXml).toContain('Dagaev fallback evidence.')
    expect(outDocXml).not.toContain('Bostrom original body.')
  })
})

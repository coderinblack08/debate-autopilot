import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import {
  buildSpeechDocx,
  extractParagraphText,
  parseDocx,
  parseDocxBlockItems,
  parseDocxBlockSummary,
  splitBodyElements
} from './docx'

/** Helper to construct a realistic Verbatim / CardMirror .docx file in memory. */
async function makeDocx(
  bodyXml: string,
  opts?: { stylesXml?: string; relsXml?: string }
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
  return zip.generateAsync({ type: 'uint8array' })
}

const p = (style: string | null, text: string) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`

describe('splitBodyElements & extractParagraphText', () => {
  it('splits nested tables, paragraphs, and self-closing elements without mangling XML', () => {
    const inner = `<w:p><w:r><w:t>Hello &amp; world</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:bookmarkStart w:id="0" w:name="b"/><w:sectPr/>`
    const els = splitBodyElements(inner)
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
    const texts = splitBodyElements(outBodyMatch[1])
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
})

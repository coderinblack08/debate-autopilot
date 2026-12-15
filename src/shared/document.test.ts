import { describe, expect, it } from 'vitest'
import {
  addRecent,
  cleanFileName,
  FLOW_FORMAT,
  parseDocument,
  relativeTime,
  serializeDocument,
  documentSerializer,
  type FlowDocument
} from './document'

const doc: FlowDocument = {
  activeSheet: 'b',
  sheets: [
    { id: 'a', name: 'Heg Adv', side: 'aff', rows: [{ '1AC': 'Heg good', src: { '1AC': { token: 't1' } } }] },
    { id: 'b', name: 'Spending DA', side: 'neg', rows: [{}, { '1NC': 'Link' }] }
  ]
}

describe('flow documents', () => {
  it('round-trips through the file format', () => {
    const text = serializeDocument(doc)
    expect(JSON.parse(text)).toMatchObject({ format: FLOW_FORMAT, version: 1 })
    expect(parseDocument(text)).toEqual({ ok: true, value: doc })
  })

  it('rejects files that are not flows', () => {
    expect(parseDocument('not json').ok).toBe(false)
    expect(parseDocument('{"sheets": []}').ok).toBe(false)
    expect(parseDocument(JSON.stringify({ format: FLOW_FORMAT, version: 99, sheets: [] }))).toEqual({
      ok: false,
      error: 'This flow was saved by a newer version of the app.'
    })
  })

  it('drops malformed sheets but keeps the rest, and keeps row positions', () => {
    const text = JSON.stringify({
      format: FLOW_FORMAT,
      version: 1,
      activeSheet: 'gone',
      sheets: [{ id: 'x', side: 'sideways', rows: [] }, { id: 'y', name: 'T', side: 'neg', rows: [null, { '1NC': 'Interp' }] }, 'junk']
    })
    const result = parseDocument(text)
    expect(result).toEqual({
      ok: true,
      value: { activeSheet: 'y', sheets: [{ id: 'y', name: 'T', side: 'neg', rows: [{}, { '1NC': 'Interp' }] }] }
    })
  })

  it('gives duplicate sheet ids a fresh one', () => {
    const text = JSON.stringify({
      format: FLOW_FORMAT,
      version: 1,
      sheets: [
        { id: 'same', name: 'A', side: 'aff', rows: [] },
        { id: 'same', name: 'B', side: 'neg', rows: [] }
      ]
    })
    const result = parseDocument(text)
    if (!result.ok) throw new Error(result.error)
    const [a, b] = result.value.sheets
    expect(a.id).toBe('same')
    expect(b.id).not.toBe('same')
  })

  it('opens an empty round with no active sheet', () => {
    expect(parseDocument(serializeDocument({ sheets: [], activeSheet: null }))).toEqual({
      ok: true,
      value: { sheets: [], activeSheet: null }
    })
  })

  it('preserves a flow sheet’s attached blockfile and ignores malformed attachments', () => {
    const withAttachment: FlowDocument = {
      activeSheet: 'a',
      sheets: [
        {
          id: 'a',
          name: 'CP',
          side: 'neg',
          rows: [],
          attachment: { path: '/blocks/cp.docx', name: 'cp' }
        }
      ]
    }
    expect(parseDocument(serializeDocument(withAttachment))).toEqual({ ok: true, value: withAttachment })

    const bad = JSON.stringify({
      format: FLOW_FORMAT,
      version: 1,
      sheets: [{ id: 'a', name: 'CP', side: 'neg', rows: [], attachment: { path: 42 } }]
    })
    expect(parseDocument(bad)).toEqual({
      ok: true,
      value: { activeSheet: 'a', sheets: [{ id: 'a', name: 'CP', side: 'neg', rows: [] }] }
    })
  })

  it('round-trips round notes and omits them when empty', () => {
    const withNotes: FlowDocument = { ...doc, notes: '2AR overview: kick DA, go for case' }
    expect(parseDocument(serializeDocument(withNotes))).toEqual({ ok: true, value: withNotes })

    const emptyNotes = serializeDocument({ ...doc, notes: '' })
    expect(JSON.parse(emptyNotes)).not.toHaveProperty('notes')
    expect(parseDocument(emptyNotes)).toEqual({ ok: true, value: doc })
  })
})

describe('recents', () => {
  it('moves a reopened file to the front without duplicating it, and caps the list', () => {
    const list = [1, 2, 3].map((n) => ({ path: `/f${n}.flow`, name: `f${n}`, openedAt: n }))
    expect(addRecent(list, { path: '/f2.flow', name: 'f2', openedAt: 9 }).map((r) => r.path)).toEqual([
      '/f2.flow',
      '/f1.flow',
      '/f3.flow'
    ])
    expect(addRecent(list, { path: '/new.flow', name: 'new', openedAt: 9 }, 2).map((r) => r.path)).toEqual([
      '/new.flow',
      '/f1.flow'
    ])
  })

  it('dates entries relative to now', () => {
    const now = new Date(2026, 11, 12, 15, 0).getTime()
    expect(relativeTime(now - 20_000, now)).toBe('Just now')
    expect(relativeTime(now - 5 * 60_000, now)).toBe('5m ago')
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3h ago')
    expect(relativeTime(new Date(2026, 11, 11, 23, 0).getTime(), now)).toBe('Yesterday')
    expect(relativeTime(new Date(2026, 11, 8, 9, 0).getTime(), now)).toBe('Tuesday')
    expect(relativeTime(new Date(2026, 10, 3).getTime(), now)).toBe('Nov 3')
    expect(relativeTime(new Date(2025, 10, 3).getTime(), now)).toBe('Nov 3, 2025')
  })
})

describe('cleanFileName', () => {
  it('strips characters files cannot have', () => {
    expect(cleanFileName('  Round 3: vs. Harvard/BM  ')).toBe('Round 3 vs. HarvardBM')
    expect(cleanFileName('Quarters.flow')).toBe('Quarters')
    expect(cleanFileName('..hidden')).toBe('hidden')
    expect(cleanFileName(' / ')).toBeNull()
  })
})

describe('documentSerializer', () => {
  const rich: FlowDocument = {
    activeSheet: 'a',
    notes: 'RFD: "aff" wins\non the perm',
    sheets: [
      {
        id: 'a',
        name: 'Adv "1"',
        side: 'aff',
        rows: [
          { '1AC': 'Warming\nOkafor 25', src: { '1AC': { token: 't', cites: [1], card: { body: 'line one\nline two' } } } },
          {},
          { '2AC': 'Perm', hl: { '2AC': true }, ext: { '2AC': true } }
        ],
        attachment: { path: '/x/Blocks.docx', name: 'Blocks' }
      },
      { id: 'b', name: 'Empty', side: 'neg', rows: [] }
    ]
  }

  it('writes exactly what serializeDocument does', () => {
    const serialize = documentSerializer()
    for (const d of [doc, rich, emptyDoc(), { ...rich, notes: undefined }, { ...rich, activeSheet: null }]) {
      expect(serialize(d)).toBe(serializeDocument(d))
    }
  })

  it('picks up a replaced sheet and keeps the unchanged ones', () => {
    const serialize = documentSerializer()
    serialize(rich)
    const edited: FlowDocument = {
      ...rich,
      sheets: [rich.sheets[0], { ...rich.sheets[1], rows: [{ '1NC': 'Link turn' }] }]
    }
    expect(serialize(edited)).toBe(serializeDocument(edited))
    expect(parseDocument(serialize(edited))).toEqual({ ok: true, value: edited })
  })
})

function emptyDoc(): FlowDocument {
  return { sheets: [], activeSheet: null }
}

describe('documentSerializer, randomized', () => {
  // Small seeded PRNG so a failure reproduces.
  const rng = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
  const nasty = ['', 'a', '"sheets": []', '\n', '\\', '"', ' ', 'é漢😀', '  ', '{"x":1}', 'line\nline']

  it('matches serializeDocument through random edits', () => {
    const rand = rng(42)
    const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]
    const str = () => Array.from({ length: Math.floor(rand() * 4) }, () => pick(nasty)).join('')
    const speeches = ['1AC', '1NC', '2AC', '2NC', '1NR', '1AR', '2NR', '2AR'] as const
    const row = () => {
      const r: Record<string, unknown> = {}
      for (const s of speeches) if (rand() < 0.4) r[s] = str() || 'x'
      if (rand() < 0.3) r.src = { [pick([...speeches])]: { token: str(), cites: [0, 1], card: { body: str() } } }
      if (rand() < 0.2) r.hl = { [pick([...speeches])]: true }
      return r
    }
    const sheet = (i: number) => ({
      id: `${str()}-${i}`,
      name: str(),
      side: pick(['aff', 'neg'] as const),
      rows: Array.from({ length: Math.floor(rand() * 5) }, row),
      ...(rand() < 0.3 ? { attachment: { path: str() || 'p', name: str() || 'n' } } : {})
    })

    const serialize = documentSerializer()
    let current: FlowDocument = { sheets: [], activeSheet: null }
    for (let step = 0; step < 500; step++) {
      const sheets = [...current.sheets]
      const op = rand()
      if (op < 0.3 || !sheets.length) sheets.push(sheet(step))
      else if (op < 0.7) {
        const i = Math.floor(rand() * sheets.length)
        sheets[i] = { ...sheets[i], rows: [...sheets[i].rows, row()] } // replaced, as the app does
      } else if (op < 0.8) sheets.splice(Math.floor(rand() * sheets.length), 1)
      else if (op < 0.9) sheets.reverse()
      current = {
        sheets,
        activeSheet: rand() < 0.2 ? null : (sheets[0]?.id ?? null),
        ...(rand() < 0.5 ? { notes: str() } : {})
      }
      expect(serialize(current)).toBe(serializeDocument(current))
    }
  })
})

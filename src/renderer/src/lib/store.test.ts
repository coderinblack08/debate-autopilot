// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'debate-autopilot:v2'
const legacy = [{ id: 'a', name: 'Old', side: 'aff', rows: [{ '1AC': 'kept' }] }]

/** A fresh copy of the store module, reading whatever is in storage now. */
async function loadStore() {
  vi.resetModules()
  return import('./store')
}
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null')

describe('prefs store', () => {
  beforeEach(() => localStorage.clear())

  it('keeps pre-file flows through prefs changes until they are migrated', async () => {
    localStorage.setItem(KEY, JSON.stringify({ theme: 'light', flows: legacy, activeId: 'a' }))
    const store = await loadStore()
    store.setPrefs((p) => ({ ...p, zoom: 1.5 }))
    store.setPrefs((p) => ({ ...p, showRowNumbers: false }))
    expect(stored()).toMatchObject({ theme: 'light', zoom: 1.5, showRowNumbers: false, flows: legacy, activeId: 'a' })
    expect(store.legacyFlows()).toEqual({ flows: legacy, activeId: 'a' })

    store.clearLegacyFlows()
    expect(stored().flows).toBeUndefined()
    store.setPrefs((p) => ({ ...p, zoom: 2 }))
    expect(stored()).toMatchObject({ zoom: 2 })
    expect(stored().flows).toBeUndefined()
    expect(store.legacyFlows()).toBeNull()
  })

  it('writes only prefs when there were never any pre-file flows', async () => {
    const store = await loadStore()
    store.setPrefs((p) => ({ ...p, theme: 'light' }))
    expect(stored()).toMatchObject({ theme: 'light' })
    expect(stored().flows).toBeUndefined()
    expect(store.legacyFlows()).toBeNull()
  })

  it('keeps an empty legacy list exactly as before', async () => {
    localStorage.setItem(KEY, JSON.stringify({ flows: [], activeId: null }))
    const store = await loadStore()
    store.setPrefs((p) => ({ ...p, zoom: 1.25 }))
    expect(stored()).toMatchObject({ zoom: 1.25, flows: [] })
  })

  it('persists and sanitizes blockfile preambles across reloads', async () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        blockfilePreambles: {
          '/blocks/da.docx': [
            { heading: 'Impact---2NC', pocket: '2NC', hat: 'Overview' },
            { heading: '   ' },
            { heading: 'Sustainability---2NC Wall' }
          ],
          '/blocks/bad.docx': 'invalid'
        }
      })
    )
    const store = await loadStore()
    store.setPrefs((p) => ({ ...p, showRowNumbers: false }))
    expect(stored().blockfilePreambles).toEqual({
      '/blocks/da.docx': [
        { heading: 'Impact---2NC', pocket: '2NC', hat: 'Overview' },
        { heading: 'Sustainability---2NC Wall' }
      ]
    })
  })
})

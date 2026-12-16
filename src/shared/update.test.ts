import { describe, expect, it } from 'vitest'
import { isNewer, parseManifest } from './update'

const file = { name: 'Debate-Autopilot-0.2.0-arm64.zip', sha512: 'a'.repeat(128), size: 10 }

describe('isNewer', () => {
  it('compares numerically, part by part', () => {
    expect(isNewer('0.10.0', '0.9.9')).toBe(true)
    expect(isNewer('1.0.0', '0.99.99')).toBe(true)
    expect(isNewer('0.1.0', '0.1.0')).toBe(false)
    expect(isNewer('0.1.0', '0.1.1')).toBe(false)
  })
})

describe('parseManifest', () => {
  it('reads a manifest and keeps only what it knows', () => {
    expect(parseManifest({ version: '0.2.0', files: { arm64: { ...file, extra: 1 } }, notes: '' })).toEqual({
      version: '0.2.0',
      files: { arm64: file }
    })
  })

  it('rejects names that could escape the download folder, and malformed fields', () => {
    const withFile = (f: object) => parseManifest({ version: '0.2.0', files: { arm64: { ...file, ...f } } })
    expect(withFile({ name: '../../evil.zip' })).toBeNull()
    expect(withFile({ name: 'a/b.zip' })).toBeNull()
    expect(withFile({ sha512: 'nope' })).toBeNull()
    expect(withFile({ size: 0 })).toBeNull()
    expect(parseManifest({ version: '../0.2.0', files: {} })).toBeNull()
    expect(parseManifest('<html>')).toBeNull()
  })
})

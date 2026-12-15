import { describe, expect, it } from 'vitest'
import { cardPrompt, cleanExtension, validateCard } from './extendCard'
import { stripFrontmatter } from './reply'

describe('stripFrontmatter', () => {
  it('drops the YAML header and keeps the Markdown', () => {
    expect(stripFrontmatter('---\nname: x\n---\n\n# Title\nBody\n')).toBe('# Title\nBody')
  })

  it('leaves a file without frontmatter alone', () => {
    expect(stripFrontmatter('# Title')).toBe('# Title')
  })
})

describe('validateCard', () => {
  it('trims fields and drops an empty highlight', () => {
    expect(validateCard({ tag: ' No RCA. ', cite: 'Dagaev 25', body: ' text ', highlighted: '' })).toEqual({
      tag: 'No RCA.',
      cite: 'Dagaev 25',
      body: 'text'
    })
  })

  it('requires a tag and a body', () => {
    expect(() => validateCard({ tag: 'x', body: '  ' })).toThrow(TypeError)
    expect(() => validateCard({ body: 'x' })).toThrow(TypeError)
    expect(() => validateCard(null)).toThrow(TypeError)
  })

  it('rejects non-strings and oversized bodies', () => {
    expect(() => validateCard({ tag: 'x', body: 5 })).toThrow(TypeError)
    expect(() => validateCard({ tag: 'x', body: 'a'.repeat(60_001) })).toThrow(TypeError)
  })
})

describe('cardPrompt', () => {
  it('lays out the card with its word count and highlighting', () => {
    const prompt = cardPrompt({ tag: 'T', cite: 'C', body: 'one two three', highlighted: 'two' })
    expect(prompt).toBe('Tag: T\nCite: C\nCard (3 words):\none two three\n\nHighlighted:\ntwo\n\nWrite the extension.')
  })
})

describe('cleanExtension', () => {
  it('normalizes the attribution and strips wrapping quotes', () => {
    expect(cleanExtension('"Russia and China disagree — that’s Dagaev."')).toBe("Russia and China disagree---that's Dagaev.")
    expect(cleanExtension('X is true -- that\'s Cross.')).toBe("X is true---that's Cross.")
  })

  it('folds line breaks into one line', () => {
    expect(cleanExtension('A is true.\nB follows---that\'s Smith.\n')).toBe("A is true. B follows---that's Smith.")
  })

  it('leaves a well-formed extension unchanged', () => {
    const text = "There's no RCA because Russia wants unilateral development---that's Dagaev."
    expect(cleanExtension(text)).toBe(text)
  })
})

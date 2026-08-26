import { describe, expect, it } from 'vitest'
import { RECOMMENDED_TAGS, parseTags, suggestTags } from '../tags'

describe('parseTags', () => {
  it('splits on any of the three separators', () => {
    expect(parseTags('a,b;c|d')).toEqual(['a', 'b', 'c', 'd'])
  })

  it('trims and lower-cases', () => {
    expect(parseTags('  Beach ,  MUSEUM  ')).toEqual(['beach', 'museum'])
  })

  it('drops empties rather than storing blank tags', () => {
    expect(parseTags('a,,b,')).toEqual(['a', 'b'])
    expect(parseTags(',,,')).toEqual([])
    expect(parseTags('')).toEqual([])
  })

  it('de-duplicates, case-insensitively', () => {
    expect(parseTags('food, Food, FOOD')).toEqual(['food'])
  })

  it('keeps spaces inside a tag', () => {
    expect(parseTags('theme park, street food')).toEqual(['theme park', 'street food'])
  })

  /**
   * The regression this function exists to prevent.
   *
   * The entries page used to feed a parsed array straight back into the input's
   * `value`, so a trailing comma was filtered away on every keystroke and the next
   * letter landed on the end of the previous tag. "railway, station" plus a new tag
   * came out as "railway, stationbeach".
   */
  it('is stable when re-parsing its own joined output', () => {
    const once = parseTags('railway, station')
    expect(parseTags(once.join(', '))).toEqual(once)
  })

  it('a trailing separator parses to the same set as without it', () => {
    // Which is exactly why the input has to keep its own draft text: the parsed
    // value cannot represent "the user is midway through typing a new tag".
    expect(parseTags('railway, station,')).toEqual(parseTags('railway, station'))
  })

  it('reads a new tag typed after a separator', () => {
    expect(parseTags('railway, station, beach')).toEqual(['railway', 'station', 'beach'])
  })
})

describe('suggestTags', () => {
  it('puts my own most-used tags first', () => {
    const out = suggestTags(['zzz-mine', 'other-mine'], [])
    expect(out[0]).toBe('zzz-mine')
    expect(out[1]).toBe('other-mine')
  })

  it('falls back to the starter set', () => {
    expect(suggestTags([], [])).toContain('holiday')
  })

  it('never suggests something already on the entry', () => {
    expect(suggestTags(['beach'], ['beach'])).not.toContain('beach')
  })

  it('respects the limit', () => {
    expect(suggestTags([], [], 5)).toHaveLength(5)
  })

  it('never repeats a suggestion', () => {
    const out = suggestTags(['beach', 'beach', 'food'], [], 20)
    expect(new Set(out).size).toBe(out.length)
  })

  it('has a starter set of only lower-case hyphenated tags', () => {
    for (const t of RECOMMENDED_TAGS) expect(t).toMatch(/^[a-z]+(-[a-z]+)*$/)
  })
})

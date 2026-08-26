import { describe, expect, it } from 'vitest'
import { describeBackfill, tagsFromOsm } from '../osmTags'

describe('tagsFromOsm', () => {
  it('prefers the exact key=value mapping', () => {
    expect(tagsFromOsm({ osmKey: 'historic', osmValue: 'monument' })).toEqual([
      'historic',
      'monument',
    ])
    expect(tagsFromOsm({ osmKey: 'leisure', osmValue: 'garden' })).toEqual(['garden'])
    expect(tagsFromOsm({ osmKey: 'railway', osmValue: 'station' })).toEqual(['railway', 'station'])
  })

  it('falls back to the key when the value is unknown', () => {
    expect(tagsFromOsm({ osmKey: 'historic', osmValue: 'something-new' })).toEqual(['historic'])
    expect(tagsFromOsm({ osmKey: 'tourism', osmValue: 'zzz' })).toEqual(['landmark'])
  })

  it('is case-insensitive', () => {
    expect(tagsFromOsm({ osmKey: 'HISTORIC', osmValue: 'Monument' })).toEqual([
      'historic',
      'monument',
    ])
  })

  it('guesses nothing rather than guessing wrong', () => {
    expect(tagsFromOsm({ osmKey: null, osmValue: null })).toEqual([])
    expect(tagsFromOsm({ osmKey: null, osmValue: 'monument' })).toEqual([])
    expect(tagsFromOsm({ osmKey: 'unmapped-key', osmValue: 'x' })).toEqual([])
  })

  it('returns a fresh array each time, so callers cannot poison the table', () => {
    const first = tagsFromOsm({ osmKey: 'historic', osmValue: 'monument' })
    first.push('injected')
    expect(tagsFromOsm({ osmKey: 'historic', osmValue: 'monument' })).toEqual([
      'historic',
      'monument',
    ])
  })

  it('emits only lower-case hyphenated tags', () => {
    for (const [k, v] of [
      ['tourism', 'theme_park'],
      ['leisure', 'water_park'],
      ['amenity', 'place_of_worship'],
      ['natural', 'cave_entrance'],
      ['place', 'suburb'],
    ]) {
      for (const tag of tagsFromOsm({ osmKey: k!, osmValue: v! })) {
        expect(tag).toMatch(/^[a-z]+(-[a-z]+)*$/)
      }
    }
  })
})

describe('describeBackfill', () => {
  it('reads correctly for one', () => {
    expect(describeBackfill(1, 0)).toBe('Tagged 1 entry.')
  })

  it('mentions what it could not classify', () => {
    expect(describeBackfill(12, 3)).toContain('3 had nothing')
  })

  it('says nothing about skips when there were none', () => {
    expect(describeBackfill(5, 0)).toBe('Tagged 5 entries.')
  })
})

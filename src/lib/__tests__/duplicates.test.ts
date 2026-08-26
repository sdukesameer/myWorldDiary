import { describe, expect, it } from 'vitest'
import type { AtlasPayload, AtlasPlace, AtlasVisit } from '@shared/types'
import { buildIndex } from '../atlas'
import { findDuplicates, nameSimilarity, nameTokens } from '../duplicates'

function place(id: string, name: string, lng: number, lat: number, over: Partial<AtlasPlace> = {}): AtlasPlace {
  return {
    id, name, kind: 'spot', parentId: null, lat, lng,
    countryCode: 'IN', countryName: 'India', cityName: null,
    photoUrl: null, photoAttribution: null, photoSource: null, ...over,
  }
}
function visit(id: string, placeId: string, on: string): AtlasVisit {
  return {
    id, placeId, tripId: null, visitedOn: on, endedOn: null, precision: 'day',
    title: null, notes: null, rating: null, tags: [], source: 'manual',
  } as AtlasVisit
}
function index(places: AtlasPlace[], visits: AtlasVisit[]) {
  return buildIndex({ places, visits, trips: [], wishes: [], pins: [], generatedAt: 0 } as AtlasPayload)
}

describe('nameTokens', () => {
  it('folds case, diacritics and punctuation', () => {
    expect(nameTokens('Café-Müller!')).toEqual(['cafe', 'muller'])
  })

  it('drops the words these duplicates differ by', () => {
    expect(nameTokens('Howrah Railway Station')).toEqual(['howrah'])
    expect(nameTokens('Jaipur Municipal Corporation')).toEqual(['jaipur'])
  })

  it('returns nothing for a name made only of noise', () => {
    expect(nameTokens('The Railway Station')).toEqual([])
  })
})

describe('nameSimilarity', () => {
  it('scores a containment as a full match', () => {
    expect(nameSimilarity('Howrah', 'Howrah Junction')).toBe(1)
    expect(nameSimilarity('Jaipur', 'Jaipur Municipal Corporation')).toBe(1)
  })

  it('scores identical names as 1', () => {
    expect(nameSimilarity('Agra Fort', 'agra fort')).toBe(1)
  })

  it('scores unrelated names at 0', () => {
    expect(nameSimilarity('Agra Fort', 'Red Fort')).toBeLessThan(0.5)
    expect(nameSimilarity('Delhi', 'Mumbai')).toBe(0)
  })

  it('is 0 when a name reduces to no tokens, rather than falsely matching', () => {
    expect(nameSimilarity('The Station', 'The Junction')).toBe(0)
  })

  it('is symmetric', () => {
    expect(nameSimilarity('A B', 'B A C')).toBe(nameSimilarity('B A C', 'A B'))
  })

  it('does not call a station and a shrine the same place', () => {
    // Found in real data: "Ajmer Junction" reduces to ["ajmer"], which appears
    // inside the dargah's long name. A bare containment rule scored this 100%.
    const score = nameSimilarity(
      'Ajmer Junction',
      'Dargah-e-Khawaja Garib Nawaz Hazrat Moinuddin Chishti (RAH) - Ajmer Sharif',
    )
    expect(score).toBeLessThan(0.5)
  })

  it('still treats a city name plus a suffix as one place', () => {
    // The case the containment rule exists for: both reduce to the same one token.
    expect(nameSimilarity('Howrah Junction', 'Howrah Railway Station')).toBe(1)
    expect(nameSimilarity('Jaipur', 'Jaipur Municipal Corporation')).toBe(1)
  })

  it('trusts containment once two real tokens line up', () => {
    expect(nameSimilarity('Agra Fort', 'Agra Fort East Gate')).toBe(1)
  })

  it('keeps two tombs in one complex apart', () => {
    expect(nameSimilarity("Humayun's Tomb", "Isa Khan's Tomb")).toBeLessThan(0.5)
  })
})

describe('findDuplicates', () => {
  it('finds nothing in a clean diary', () => {
    const i = index(
      [place('a', 'Agra Fort', 78.02, 27.18), place('b', 'Red Fort', 77.24, 28.65)],
      [visit('v1', 'a', '2026-01-01'), visit('v2', 'b', '2026-01-02')],
    )
    expect(findDuplicates(i)).toEqual([])
  })

  it('pairs the same doorway recorded twice', () => {
    const i = index(
      [
        place('a', 'Howrah Junction', 88.3426, 22.5839),
        place('b', 'Howrah Railway Station', 88.3430, 22.5842),
      ],
      [visit('v1', 'a', '2026-01-01'), visit('v2', 'a', '2026-02-01'), visit('v3', 'b', '2026-03-01')],
    )
    const pairs = findDuplicates(i)
    expect(pairs).toHaveLength(1)
    // Two visits beats one, so 'a' survives.
    expect(pairs[0]!.keep.id).toBe('a')
    expect(pairs[0]!.drop.id).toBe('b')
    expect(pairs[0]!.metres).toBeLessThan(100)
  })

  it('does not pair two adjacent but differently named places', () => {
    const i = index(
      [place('a', 'Jantar Mantar', 75.82, 26.92), place('b', 'City Palace', 75.8205, 26.9203)],
      [visit('v1', 'a', '2026-01-01'), visit('v2', 'b', '2026-01-01')],
    )
    expect(findDuplicates(i)).toEqual([])
  })

  it('does not pair identically named places far apart', () => {
    const i = index(
      [place('a', 'Central Station', 4.9, 52.37), place('b', 'Central Station', -0.12, 51.5)],
      [visit('v1', 'a', '2026-01-01'), visit('v2', 'b', '2026-01-01')],
    )
    expect(findDuplicates(i)).toEqual([])
  })

  it('keeps the row with a photo when visit counts tie', () => {
    const i = index(
      [
        place('a', 'Agra Fort', 78.0210, 27.1795),
        place('b', 'Agra Fort', 78.0211, 27.1796, { photoUrl: 'https://x/y.jpg' }),
      ],
      [visit('v1', 'a', '2026-01-01'), visit('v2', 'b', '2026-01-02')],
    )
    expect(findDuplicates(i)[0]!.keep.id).toBe('b')
  })

  it('prefers the shorter name when visits and photos tie', () => {
    const i = index(
      [
        place('a', 'Jaipur Municipal Corporation', 75.7873, 26.9124),
        place('b', 'Jaipur', 75.7874, 26.9125),
      ],
      [visit('v1', 'a', '2026-01-01'), visit('v2', 'b', '2026-01-02')],
    )
    expect(findDuplicates(i)[0]!.keep.name).toBe('Jaipur')
  })

  it('never drops the same place twice', () => {
    const i = index(
      [
        place('a', 'Agra Fort', 78.0210, 27.1795),
        place('b', 'Agra Fort', 78.0211, 27.1796),
        place('c', 'Agra Fort', 78.0212, 27.1797),
      ],
      [visit('v1', 'a', '2026-01-01')],
    )
    const pairs = findDuplicates(i)
    const dropped = pairs.map((p) => p.drop.id)
    expect(new Set(dropped).size).toBe(dropped.length)
    // And a place kept in one pair is never dropped in another.
    for (const p of pairs) expect(dropped).not.toContain(p.keep.id)
  })

  it('respects a tighter radius', () => {
    const places = [
      place('a', 'Howrah', 88.3426, 22.5839),
      place('b', 'Howrah Station', 88.3450, 22.5860),
    ]
    const i = index(places, [visit('v1', 'a', '2026-01-01')])
    expect(findDuplicates(i, { maxMetres: 500 })).toHaveLength(1)
    expect(findDuplicates(i, { maxMetres: 50 })).toHaveLength(0)
  })

  it('is stable for an empty diary', () => {
    expect(findDuplicates(index([], []))).toEqual([])
  })
})

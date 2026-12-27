import { describe, expect, it } from 'vitest'
import type { AtlasPayload } from '@shared/types'
import { buildIndex } from '@/lib/atlas'
import type { AtlasIndex, VisitWithPlace } from '@/lib/atlas'
import { collectStamps, escapeXml, stampDate, stampFilename, stampSheetSvg, stampSpec, stampSvg } from '@/lib/stamps'
import type { StampSubject } from '@/lib/stamps'

const subject = (over: Partial<StampSubject> = {}): StampSubject => ({
  kind: 'country',
  key: 'JP',
  name: 'Japan',
  countryCode: 'JP',
  countryName: 'Japan',
  firstOn: '2024-01-12',
  firstPrecision: 'day',
  visits: 3,
  cities: 2,
  placeId: 'p1',
  ...over,
})

describe('stampSpec', () => {
  it('is deterministic for the same subject', () => {
    expect(stampSpec(subject())).toEqual(stampSpec(subject()))
    expect(stampSvg(stampSpec(subject()))).toBe(stampSvg(stampSpec(subject())))
  })

  it('inks by continent and keeps the tilt small', () => {
    expect(stampSpec(subject()).ink).toBe('#b4232c') // Asia
    expect(stampSpec(subject({ key: 'FR', countryCode: 'FR' })).ink).toBe('#1d4a9c') // Europe
    for (const k of ['A', 'B', 'C', 'DE', 'US', 'IN:Delhi', 'xyz']) {
      const r = stampSpec(subject({ key: k })).rotate
      expect(Math.abs(r)).toBeLessThanOrEqual(9)
    }
  })

  it('gives cities straight-edged stamps', () => {
    for (const k of ['JP:Tokyo', 'FR:Paris', 'IN:Delhi', 'US:Austin']) {
      expect(['rect', 'octagon']).toContain(stampSpec(subject({ kind: 'city', key: k })).shape)
    }
  })
})

describe('stampDate', () => {
  it('follows the recorded precision', () => {
    expect(stampDate('2024-01-12', 'day')).toBe('12 JAN 2024')
    expect(stampDate('2024-01-01', 'month')).toBe('JAN 2024')
    expect(stampDate('1998-01-01', 'year')).toBe('1998')
  })
})

describe('escaping', () => {
  const nasty = `"><script>alert(1)</script><svg onload='x'>&`

  it('escapes XML specials', () => {
    expect(escapeXml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&apos;')
  })

  it('never lets a place name break out of the SVG text', () => {
    for (const kind of ['country', 'city'] as const) {
      for (const key of ['K1', 'K2', 'K3', 'K4', 'K5', 'K6']) {
        const svg = stampSvg(stampSpec(subject({ kind, key, name: nasty, countryName: nasty, countryCode: '<b>' })))
        expect(svg).not.toContain('<script')
        expect(svg).not.toContain('<b>')
        expect(svg).not.toMatch(/<svg[^>]*onload/i)
        expect(svg.match(/<svg/g)).toHaveLength(1)
      }
    }
    const sheet = stampSheetSvg([stampSpec(subject({ name: nasty }))], { title: nasty, subtitle: nasty })
    expect(sheet).not.toContain('<script')
    expect(sheet).not.toMatch(/<svg[^>]*onload/i)
  })

  it('makes a safe filename', () => {
    expect(stampFilename(subject({ name: 'São Tomé & Príncipe' }))).toBe('stamp-sao-tome-principe.png')
    expect(stampFilename(subject({ name: '../../etc', key: 'X' }))).toBe('stamp-etc.png')
  })
})

describe('collectStamps', () => {
  it('collects one stamp per country and city, dated by the first visit', () => {
    const place = (id: string, cc: string, country: string, city: string | null, lat: number, lng: number) => ({
      id, name: city ?? country, kind: 'spot' as never, parentId: null, lat, lng,
      countryCode: cc, countryName: country, cityName: city, photoUrl: null, photoAttribution: null, photoSource: null,
    })
    const visit = (id: string, on: string, p: ReturnType<typeof place>): VisitWithPlace => ({
      id, placeId: p.id, tripId: null, visitedOn: on, endedOn: null, precision: 'day',
      title: null, notes: null, rating: null, tags: [], source: 'manual', place: p,
    })
    const tokyo = place('a', 'JP', 'Japan', 'Tokyo', 35.68, 139.69)
    const kyoto = place('b', 'JP', 'Japan', 'Kyoto', 35.01, 135.77)
    const paris = place('c', 'FR', 'France', 'Paris', 48.86, 2.35)
    const index = {
      payload: { pins: [] },
      chronological: [visit('1', '2019-04-01', tokyo), visit('2', '2019-04-05', kyoto), visit('3', '2022-06-01', paris), visit('4', '2023-01-01', tokyo)],
    } as unknown as AtlasIndex

    const { countries, cities } = collectStamps(index)
    expect(countries.map((c) => [c.key, c.firstOn, c.visits, c.cities])).toEqual([
      ['JP', '2019-04-01', 3, 2],
      ['FR', '2022-06-01', 1, 1],
    ])
    expect(cities.map((c) => [c.name, c.visits])).toEqual([
      ['Tokyo', 2],
      ['Kyoto', 1],
      ['Paris', 1],
    ])
  })
})

describe('collectStamps, by year and without home', () => {
  const place = (id: string, name: string, lat: number, lng: number) => ({
    id, name, kind: 'spot', parentId: null, lat, lng, countryCode: 'IN', countryName: 'India', cityName: name,
    photoUrl: null, photoAttribution: null, photoSource: null,
  })
  const visit = (id: string, placeId: string, visitedOn: string) => ({
    id, placeId, tripId: null, visitedOn, endedOn: null, precision: 'day', title: null, notes: null, rating: null,
    tags: [], source: 'manual',
  })
  const diary = (pins: unknown[]) =>
    buildIndex({
      places: [place('d', 'Dhanbad', 23.8, 86.43), place('k', 'Kolkata', 22.56, 88.36), place('g', 'Panaji', 15.49, 73.83)],
      visits: [visit('1', 'k', '2024-05-01'), visit('2', 'd', '2025-04-12'), visit('3', 'k', '2026-03-25'), visit('4', 'g', '2026-09-27')],
      trips: [], wishes: [], pins, generatedAt: 0,
    } as unknown as AtlasPayload)
  const home = { id: 'h', label: 'Home', icon: 'home', lat: 23.79, lng: 86.44, isHome: true }

  it('leaves out the city the home pin is in, and years spent only there', () => {
    const { cities, years } = collectStamps(diary([home]))
    expect(cities.map((c) => c.name)).toEqual(['Kolkata', 'Goa'])
    expect(years).toEqual([2026, 2024])
  })

  it('keeps a city across the border from home, and one a home is only near', () => {
    const cities = (pin: object, places: ReturnType<typeof place>[]) =>
      collectStamps(
        buildIndex({
          places, visits: places.map((p) => visit(p.id, p.id, '2024-05-01')), trips: [], wishes: [],
          pins: [{ ...home, ...pin }], generatedAt: 0,
        } as unknown as AtlasPayload),
      ).cities.map((c) => c.name)

    const singapore = { ...place('s', 'Singapore', 1.284, 103.861), countryCode: 'SG', countryName: 'Singapore' }
    expect(cities({ lat: 1.49, lng: 103.74, countryCode: 'MY' }, [singapore])).toEqual(['Singapore'])

    // Home 45 km north of Kolkata, out of the city; the visit is on its near edge.
    const kolkata = place('k', 'Kolkata', 22.72, 88.4)
    expect(cities({ lat: 22.97, lng: 88.4, countryCode: 'IN' }, [kolkata])).toEqual(['Kolkata'])

    // Home in a suburb hides the whole city, wherever in it the visits were.
    const redFort = place('r', 'Delhi', 28.656, 77.241)
    expect(cities({ lat: 28.42, lng: 77.04, countryCode: 'IN' }, [redFort])).toEqual([])

    // Home in a small town no city list knows.
    expect(cities({ lat: 34.15, lng: 77.58, countryCode: 'IN' }, [place('l', 'Leh', 34.16, 77.57)])).toEqual([])
  })

  it('hides nothing without a home pin', () => {
    expect(collectStamps(diary([])).cities.map((c) => c.name)).toEqual(['Kolkata', 'Dhanbad', 'Goa'])
    expect(collectStamps(diary([{ ...home, isHome: false }])).cities).toHaveLength(3)
  })

  it('narrows to one year, dated within it, and still lists every year', () => {
    const { cities, countries, years } = collectStamps(diary([home]), 2026)
    expect(cities.map((c) => [c.name, c.firstOn, c.visits])).toEqual([
      ['Kolkata', '2026-03-25', 1],
      ['Goa', '2026-09-27', 1],
    ])
    expect(countries.map((c) => [c.firstOn, c.cities])).toEqual([['2026-03-25', 2]])
    expect(years).toEqual([2026, 2024])
  })
})

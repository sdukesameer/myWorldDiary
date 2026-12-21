import { describe, expect, it } from 'vitest'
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

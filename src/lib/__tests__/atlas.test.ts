import { describe, expect, it } from 'vitest'
import type { AtlasPayload, AtlasPin, AtlasPlace, AtlasVisit } from '@shared/types'
import {
  boundsOf,
  buildArcs,
  buildGeo,
  buildIndex,
  filterIndex,
  formatVisitDate,
  toUnix,
  visitColours,
} from '../atlas'
import { haversineKm } from '../geo'

function place(id: string, lng: number, lat: number, over: Partial<AtlasPlace> = {}): AtlasPlace {
  return {
    id,
    name: id,
    kind: 'spot',
    parentId: null,
    lat,
    lng,
    countryCode: 'IN',
    countryName: 'India',
    cityName: null,
    photoUrl: null,
    photoAttribution: null,
    photoSource: null,
    ...over,
  }
}

function visit(id: string, placeId: string, visitedOn: string, over: Partial<AtlasVisit> = {}): AtlasVisit {
  return {
    id,
    placeId,
    tripId: null,
    visitedOn,
    endedOn: null,
    precision: 'day',
    title: null,
    notes: null,
    rating: null,
    tags: [],
    source: 'manual',
    ...over,
  } as AtlasVisit
}

function payload(over: Partial<AtlasPayload> = {}): AtlasPayload {
  return { places: [], visits: [], trips: [], wishes: [], pins: [], generatedAt: 0, ...over }
}

const HOME: AtlasPin = {
  id: 'pin_home',
  label: 'Home',
  icon: 'home',
  isHome: true,
  lat: 22.57,
  lng: 88.36,
} as AtlasPin

describe('formatVisitDate', () => {
  it('never states a precision it does not have', () => {
    expect(formatVisitDate('1998-01-01', 'year')).toBe('1998')
    expect(formatVisitDate('2019-03-01', 'month')).toBe('Mar 2019')
    expect(formatVisitDate('2026-03-14', 'day')).toBe('14/03/2026')
  })
})

describe('toUnix', () => {
  it('is midday UTC, so a timezone cannot shift the date', () => {
    expect(toUnix('2026-03-14')).toBe(Date.UTC(2026, 2, 14, 12) / 1000)
  })

  it('returns 0 rather than NaN for junk', () => {
    expect(toUnix('not-a-date')).toBe(0)
  })
})

describe('buildIndex — totalKm', () => {
  it('is zero with no visits', () => {
    expect(buildIndex(payload()).totalKm).toBe(0)
  })

  it('measures out and back from home for a single-stop journey', () => {
    const index = buildIndex(
      payload({
        pins: [HOME],
        places: [place('home', 88.36, 22.57), place('delhi', 77.21, 28.61)],
        visits: [visit('v1', 'delhi', '2026-03-01')],
      }),
    )
    const oneWay = haversineKm({ lng: 88.36, lat: 22.57 }, { lng: 77.21, lat: 28.61 })
    expect(index.totalKm).toBeCloseTo(oneWay * 2, 3)
  })

  it('chains stops within a journey, home at both ends only', () => {
    const index = buildIndex(
      payload({
        pins: [HOME],
        places: [place('a', 77.21, 28.61), place('b', 78.04, 27.18)],
        visits: [visit('v1', 'a', '2026-03-01'), visit('v2', 'b', '2026-03-02')],
      }),
    )
    const home = { lng: 88.36, lat: 22.57 }
    const a = { lng: 77.21, lat: 28.61 }
    const b = { lng: 78.04, lat: 27.18 }
    const expected = haversineKm(home, a) + haversineKm(a, b) + haversineKm(b, home)
    expect(index.totalKm).toBeCloseTo(expected, 3)
  })

  it('counts two journeys as two returns home, not one continuous chain', () => {
    const index = buildIndex(
      payload({
        pins: [HOME],
        places: [place('a', 77.21, 28.61)],
        // Same place, two visits far enough apart to be separate journeys.
        visits: [visit('v1', 'a', '2026-01-01'), visit('v2', 'a', '2026-06-01')],
      }),
    )
    const oneWay = haversineKm({ lng: 88.36, lat: 22.57 }, { lng: 77.21, lat: 28.61 })
    expect(index.totalKm).toBeCloseTo(oneWay * 4, 3)
  })

  it('falls back to a plain chain with no home to measure from', () => {
    const index = buildIndex(
      payload({
        places: [place('a', 77.21, 28.61), place('b', 78.04, 27.18)],
        visits: [visit('v1', 'a', '2026-03-01'), visit('v2', 'b', '2026-03-02')],
      }),
    )
    expect(index.totalKm).toBeCloseTo(
      haversineKm({ lng: 77.21, lat: 28.61 }, { lng: 78.04, lat: 27.18 }),
      3,
    )
  })
})

describe('buildIndex — shape', () => {
  it('lists years ascending and de-duplicated', () => {
    const index = buildIndex(
      payload({
        places: [place('a', 1, 1)],
        visits: [
          visit('v3', 'a', '2026-01-01'),
          visit('v1', 'a', '2007-01-01'),
          visit('v2', 'a', '2026-06-01'),
        ],
      }),
    )
    expect(index.years).toEqual([2007, 2026])
  })

  it('orders chronological oldest first', () => {
    const index = buildIndex(
      payload({
        places: [place('a', 1, 1)],
        visits: [visit('v2', 'a', '2026-06-01'), visit('v1', 'a', '2026-01-01')],
      }),
    )
    expect(index.chronological.map((v) => v.id)).toEqual(['v1', 'v2'])
  })

  it('drops a visit whose place is missing rather than crashing', () => {
    const index = buildIndex(
      payload({ places: [], visits: [visit('orphan', 'gone', '2026-01-01')] }),
    )
    expect(index.chronological).toHaveLength(0)
  })
})

describe('buildArcs', () => {
  const base = payload({
    pins: [HOME],
    places: [place('a', 77.21, 28.61), place('b', 78.04, 27.18)],
    visits: [visit('v1', 'a', '2026-03-01'), visit('v2', 'b', '2026-03-02')],
  })

  it('draws one leg between two consecutive places', () => {
    const arcs = buildArcs(buildIndex(base))
    expect(arcs.features).toHaveLength(1)
  })

  it('carries both endpoints as real coordinates', () => {
    const props = buildArcs(buildIndex(base)).features[0]!.properties!
    expect(props.fromLng).toBeCloseTo(77.21, 6)
    expect(props.fromLat).toBeCloseTo(28.61, 6)
    expect(props.toLng).toBeCloseTo(78.04, 6)
    expect(props.toLat).toBeCloseTo(27.18, 6)
  })

  it('names both ends', () => {
    const props = buildArcs(buildIndex(base)).features[0]!.properties!
    expect(props.fromName).toBe('a')
    expect(props.toName).toBe('b')
  })

  it('does not draw a leg from a place to itself', () => {
    const arcs = buildArcs(
      buildIndex(
        payload({
          places: [place('a', 77.21, 28.61)],
          visits: [visit('v1', 'a', '2026-03-01'), visit('v2', 'a', '2026-03-02')],
        }),
      ),
    )
    expect(arcs.features).toHaveLength(0)
  })

  it('keeps a sub-kilometre walk — the bug that dropped 13 real legs', () => {
    const arcs = buildArcs(
      buildIndex(
        payload({
          places: [place('cc', 77.2303, 28.6506), place('rf', 77.241, 28.6562)],
          visits: [visit('v1', 'cc', '2026-03-01'), visit('v2', 'rf', '2026-03-01')],
        }),
      ),
    )
    expect(arcs.features).toHaveLength(1)
    expect(arcs.features[0]!.properties!.km).toBeLessThan(2)
  })

  it('still skips two records of the same doorway', () => {
    const arcs = buildArcs(
      buildIndex(
        payload({
          places: [place('x', 77.23, 28.65), place('y', 77.23005, 28.65003)],
          visits: [visit('v1', 'x', '2026-03-01'), visit('v2', 'y', '2026-03-01')],
        }),
      ),
    )
    expect(arcs.features).toHaveLength(0)
  })

  it('does not put a colour on the line any more', () => {
    const props = buildArcs(buildIndex(base)).features[0]!.properties!
    expect(props.color).toBeUndefined()
    expect(props.dayColor).toBeUndefined()
  })
})

describe('visitColours', () => {
  it('colours every visit', () => {
    const index = buildIndex(
      payload({
        places: [place('a', 1, 1), place('b', 2, 2)],
        visits: [visit('v1', 'a', '2026-01-01'), visit('v2', 'b', '2026-06-01')],
      }),
    )
    const colours = visitColours(index)
    expect(colours.size).toBe(2)
    for (const c of colours.values()) expect(c.colour).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('gives two separate journeys different colours', () => {
    const index = buildIndex(
      payload({
        places: [place('a', 1, 1)],
        visits: [visit('v1', 'a', '2026-01-01'), visit('v2', 'a', '2026-06-01')],
      }),
    )
    const c = visitColours(index)
    expect(c.get('v1')!.colour).not.toBe(c.get('v2')!.colour)
  })

  it('ignores a trip row colour in favour of the palette', () => {
    const index = buildIndex(
      payload({
        places: [place('a', 1, 1)],
        visits: [visit('v1', 'a', '2026-01-01', { tripId: 't1' })],
        trips: [{ id: 't1', title: 'T', startDate: null, endDate: null, notes: null, color: '#ff00ff' }] as never,
      }),
    )
    expect(visitColours(index).get('v1')!.colour).not.toBe('#ff00ff')
  })
})

describe('filterIndex', () => {
  const base = payload({
    places: [place('a', 1, 1), place('b', 2, 2)],
    visits: [
      visit('v1', 'a', '2019-03-01', { tags: ['beach'] }),
      visit('v2', 'b', '2026-03-01', { tags: ['historic'] }),
    ],
  })

  it('returns the same object when nothing is filtered', () => {
    const index = buildIndex(base)
    expect(filterIndex(index, {})).toBe(index)
  })

  it('narrows by tag, and drops the places left empty', () => {
    const view = filterIndex(buildIndex(base), { tag: 'beach' })
    expect(view.chronological.map((v) => v.id)).toEqual(['v1'])
    expect(view.payload.places.map((p) => p.id)).toEqual(['a'])
  })

  it('narrows by year', () => {
    const view = filterIndex(buildIndex(base), { year: 2019 })
    expect(view.chronological.map((v) => v.id)).toEqual(['v1'])
    expect(view.years).toEqual([2019])
  })

  it('combines tag and year', () => {
    expect(filterIndex(buildIndex(base), { tag: 'beach', year: 2026 }).chronological).toHaveLength(0)
  })

  it('hides a pending delete', () => {
    const view = filterIndex(buildIndex(base), { hideVisitIds: new Set(['v1']) })
    expect(view.chronological.map((v) => v.id)).toEqual(['v2'])
  })

  it('keeps a wished place even when its visits are filtered out', () => {
    const withWish = buildIndex(
      payload({
        ...base,
        wishes: [{ id: 'w1', placeId: 'b', note: null, createdAt: 0 }] as never,
      }),
    )
    const view = filterIndex(withWish, { tag: 'beach' })
    expect(view.payload.places.map((p) => p.id).sort()).toEqual(['a', 'b'])
  })
})

describe('buildGeo', () => {
  const index = buildIndex(
    payload({
      pins: [HOME],
      places: [
        place('a', 77.21, 28.61, { cityName: 'Delhi' }),
        place('b', 77.22, 28.62, { cityName: 'Delhi' }),
      ],
      visits: [visit('v1', 'a', '2026-03-01'), visit('v2', 'b', '2026-03-02')],
    }),
  )

  it('builds every tier', () => {
    const geo = buildGeo(index)
    expect(geo.spots.features).toHaveLength(2)
    expect(geo.cities.features).toHaveLength(1)
    expect(geo.countries.features).toHaveLength(1)
    expect(geo.pins.features).toHaveLength(1)
  })

  it('counts the places in a city', () => {
    expect(buildGeo(index).cities.features[0]!.properties!.placeCount).toBe(2)
  })

  it('gives a single-journey city one colour and a multi-journey city none', () => {
    const single = buildGeo(index).cities.features[0]!.properties!
    expect(single.color).toBeTruthy()
    expect(single.journeyCount).toBe(1)

    const multi = buildGeo(
      buildIndex(
        payload({
          places: [place('a', 77.21, 28.61, { cityName: 'Delhi' })],
          visits: [visit('v1', 'a', '2026-01-01'), visit('v2', 'a', '2026-06-01')],
        }),
      ),
    ).cities.features[0]!.properties!
    expect(multi.journeyCount).toBe(2)
    expect(multi.color).toBeNull()
  })

  it('leaves out a place with no visits', () => {
    const geo = buildGeo(
      buildIndex(payload({ places: [place('unvisited', 1, 1)], visits: [] })),
    )
    expect(geo.spots.features).toHaveLength(0)
  })

  it('marks the home pin', () => {
    expect(buildGeo(index).pins.features[0]!.properties!.isHome).toBe(true)
  })
})

describe('showing one tier or one city', () => {
  const index = buildIndex(
    payload({
      places: [
        place('fort', 77.24, 28.66, { cityName: 'Chandni Chowk' }),
        place('gate', 77.23, 28.61, { cityName: 'New Delhi' }),
        place('taj', 78.04, 27.17, { cityName: 'Agra' }),
      ],
      visits: [visit('v1', 'fort', '2026-03-01'), visit('v2', 'gate', '2026-03-02'), visit('v3', 'taj', '2026-03-03')],
    }),
  )

  it('draws grouped cities, not wards', () => {
    expect(buildGeo(index).cities.features.map((f) => f.properties!.name)).toEqual(['Delhi', 'Agra'])
  })

  it('joins the lines to the dots being shown', () => {
    const geo = buildGeo(index, undefined, 'cities')
    expect(geo.arcs.features).toHaveLength(1)
    const arc = geo.arcs.features[0]!.properties!
    expect([arc.fromName, arc.toName]).toEqual(['Delhi', 'Agra'])
    const [lng, lat] = (geo.cities.features[0]!.geometry as GeoJSON.Point).coordinates
    expect([arc.fromLng, arc.fromLat]).toEqual([lng, lat])
    expect(buildGeo(index, undefined, 'countries').arcs.features).toHaveLength(0)
  })

  it('narrows to a set of places', () => {
    const view = filterIndex(index, { placeIds: new Set(['fort', 'gate']) })
    expect(view.chronological.map((v) => v.id)).toEqual(['v1', 'v2'])
  })

  it('boxes places, across the antimeridian too', () => {
    expect(boundsOf([{ lng: 73, lat: 15 }, { lng: 74, lat: 16 }])).toEqual([[73, 15], [74, 16]])
    const [[west], [east]] = boundsOf([{ lng: 179, lat: -17 }, { lng: -179, lat: -16 }])
    expect(east - west).toBeCloseTo(2)
  })
})

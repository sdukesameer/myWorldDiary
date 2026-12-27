import { describe, expect, it } from 'vitest'
import type { AtlasPlace } from '@shared/types'
import { groupPlacesByCity } from '@/lib/cityGroups'

const place = (
  cityName: string | null,
  countryCode: string,
  lat: number,
  lng: number,
  kind: AtlasPlace['kind'] = 'spot',
): AtlasPlace => ({
  id: `${cityName}:${lat},${lng}`, name: cityName ?? 'Somewhere', kind, parentId: null, lat, lng,
  countryCode, countryName: null, cityName, photoUrl: null, photoAttribution: null, photoSource: null,
})

const names = (places: AtlasPlace[]) => {
  const groups = groupPlacesByCity(places)
  return places.map((p) => groups.get(p.id)?.name ?? null)
}

describe('groupPlacesByCity', () => {
  it('puts every stop in Goa under Goa', () => {
    expect(
      names([
        place('Margao', 'IN', 15.27, 73.96),
        place('Panaji', 'IN', 15.49, 73.83),
        place('Anjuna', 'IN', 15.58, 73.74),
        place('Mandrem', 'IN', 15.66, 73.71),
        place('Agonda', 'IN', 15.04, 73.99),
        place(null, 'IN', 15.55, 73.75),
      ]),
    ).toEqual(Array(6).fill('Goa'))
  })

  it('folds wards and neighbouring cities into the metro', () => {
    expect(names([place('A Ward', 'IN', 18.93, 72.83), place('G/N Ward', 'IN', 19.02, 72.84)])).toEqual(['Mumbai', 'Mumbai'])
    expect(
      names([place('Kolkata', 'IN', 22.54, 88.34), place('Howrah', 'IN', 22.59, 88.31), place('Kolaghat', 'IN', 22.43, 87.87)]),
    ).toEqual(['Kolkata', 'Kolkata', 'Kolkata'])
    expect(names([place('New Delhi', 'IN', 28.61, 77.21), place('Gurgaon', 'IN', 28.46, 77.03)])).toEqual(['Delhi', 'Delhi'])
  })

  it('splits the UAE into Abu Dhabi, Dubai and Al Ain, in English', () => {
    expect(
      names([
        place('الروضة', 'AE', 24.42, 54.44),
        place('الوَثْبَة', 'AE', 24.26, 54.61),
        place('دبي', 'AE', 25.2, 55.27),
        place('مرسى دبي', 'AE', 25.08, 55.14),
        place('جبل حَفيت', 'AE', 24.06, 55.78),
      ]),
    ).toEqual(['Abu Dhabi', 'Abu Dhabi', 'Dubai', 'Dubai', 'Al Ain'])
  })

  it('keeps separate cities separate', () => {
    const cities: [string, number, number][] = [
      ['Hyderabad', 17.39, 78.49], ['Raipur', 21.25, 81.63], ['Bhopal', 23.26, 77.41], ['Dhanbad', 23.8, 86.43],
      ['Jaipur', 26.92, 75.79], ['Ajmer', 26.45, 74.64], ['Udaipur', 24.58, 73.71], ['Agra', 27.18, 78.04],
    ]
    expect(names(cities.map(([n, lat, lng]) => place(n, 'IN', lat, lng)))).toEqual(cities.map(([n]) => n))
  })

  it('never stamps a city you only passed near', () => {
    const sanchi = place('Sanchi', 'IN', 23.48, 77.74)
    expect(names([sanchi])).toEqual(['Sanchi'])
    expect(names([sanchi, place('Bhopal', 'IN', 23.26, 77.41)])).toEqual(['Bhopal', 'Bhopal'])
  })

  it('clusters places near no known city around the first one', () => {
    expect(names([place('Leh', 'IN', 34.16, 77.58), place('Shey', 'IN', 34.07, 77.63)])).toEqual(['Leh', 'Leh'])
  })

  it('files a suburb under its city even if you never saw the city itself', () => {
    expect(names([place('Gurugram', 'IN', 28.42, 77.04)])).toEqual(['Delhi'])
    expect(names([place('Sharjah', 'AE', 25.35, 55.42)])).toEqual(['Dubai'])
  })

  it('groups a place with no city name whether it comes first or last', () => {
    const [leh, monastery] = [place('Leh', 'IN', 34.15, 77.58), place(null, 'IN', 34.1, 77.63)]
    expect(names([monastery, leh])).toEqual(['Leh', 'Leh'])
    expect(names([leh, monastery])).toEqual(['Leh', 'Leh'])
  })

  it('does not cross borders, and ignores whole countries', () => {
    expect(names([place('Singapore', 'SG', 1.29, 103.85), place('Johor Bahru', 'MY', 1.49, 103.74)])).toEqual([
      'Singapore',
      'Johor Bahru',
    ])
    expect(names([place(null, 'IN', 21.15, 79.09, 'country')])).toEqual([null])
  })
})

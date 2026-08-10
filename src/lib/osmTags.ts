import type { GeocodeResult } from '@shared/types'

/**
 * Tags derived from what OpenStreetMap already says a place is.
 *
 * No API key, no per-call cost, no new dependency, and it works retroactively on
 * every place already in the diary — because the geocoder that found them can be
 * asked again for free. A language model would read a nicer sentence out of your
 * notes, but the thing you actually want tagged is the *kind of place*, and OSM has
 * classified that by hand already: `historic=monument`, `leisure=garden`,
 * `railway=station`. Paying an API to re-derive facts that ship with the data would
 * be worse and slower.
 *
 * Keyed `osm_key` then `osm_key=osm_value`, most specific winning. Every entry is
 * lower-case and hyphenated to match the tags the rest of the app writes.
 */
const BY_VALUE: Record<string, string[]> = {
  // Historic
  'historic=monument': ['historic', 'monument'],
  'historic=memorial': ['historic', 'memorial'],
  'historic=castle': ['historic', 'castle'],
  'historic=fort': ['historic', 'fort'],
  'historic=ruins': ['historic', 'ruins'],
  'historic=archaeological_site': ['historic', 'archaeology'],
  'historic=tomb': ['historic', 'tomb'],
  'historic=palace': ['historic', 'palace'],

  // Tourism
  'tourism=museum': ['museum', 'culture'],
  'tourism=gallery': ['gallery', 'art'],
  'tourism=attraction': ['landmark'],
  'tourism=viewpoint': ['viewpoint'],
  'tourism=zoo': ['zoo', 'wildlife'],
  'tourism=aquarium': ['aquarium', 'wildlife'],
  'tourism=theme_park': ['theme-park'],
  'tourism=hotel': ['hotel', 'stay'],
  'tourism=guest_house': ['stay'],
  'tourism=hostel': ['stay'],
  'tourism=camp_site': ['camping', 'outdoors'],

  // Green and blue
  'leisure=garden': ['garden'],
  'leisure=park': ['park'],
  'leisure=nature_reserve': ['nature', 'wildlife'],
  'leisure=beach_resort': ['beach'],
  'leisure=stadium': ['stadium', 'sport'],
  'leisure=water_park': ['water-park'],
  'natural=beach': ['beach'],
  'natural=peak': ['mountains', 'viewpoint'],
  'natural=volcano': ['volcano', 'mountains'],
  'natural=waterfall': ['waterfall', 'nature'],
  'natural=cave_entrance': ['cave'],
  'natural=glacier': ['glacier', 'mountains'],
  'natural=wood': ['forest', 'nature'],
  'natural=water': ['lake'],
  'natural=bay': ['coast'],
  'natural=desert': ['desert'],

  // Worship — named specifically, because "religion" is not what anyone searches
  'amenity=place_of_worship': ['temple'],
  'building=mosque': ['mosque'],
  'building=temple': ['temple'],
  'building=church': ['church'],

  // Food and night
  'amenity=restaurant': ['food'],
  'amenity=cafe': ['cafe', 'food'],
  'amenity=bar': ['nightlife'],
  'amenity=pub': ['nightlife'],
  'amenity=nightclub': ['nightlife'],
  'amenity=marketplace': ['market', 'shopping'],

  // Transit — worth tagging because a journey is full of it
  'railway=station': ['railway', 'station'],
  'railway=halt': ['railway', 'station'],
  'aeroway=aerodrome': ['airport'],
  'amenity=ferry_terminal': ['ferry'],
  'amenity=bus_station': ['bus'],

  // Settlements
  'place=city': ['city'],
  'place=town': ['town'],
  'place=village': ['village'],
  'place=island': ['island'],
  'place=suburb': ['neighbourhood'],
}

/** Fallbacks when the exact value is not one we know. */
const BY_KEY: Record<string, string[]> = {
  historic: ['historic'],
  tourism: ['landmark'],
  leisure: ['leisure'],
  natural: ['nature'],
  shop: ['shopping'],
  railway: ['railway'],
  aeroway: ['airport'],
}

/**
 * The tags for one geocoder hit.
 *
 * Returns an empty array rather than guessing when OSM has not classified the
 * place usefully — a wrong tag is worse than no tag, because it will be trusted
 * later by the tag filter.
 */
export function tagsFromOsm(hit: Pick<GeocodeResult, 'osmKey' | 'osmValue'>): string[] {
  const key = hit.osmKey?.toLowerCase()
  const value = hit.osmValue?.toLowerCase()
  if (!key) return []

  if (value) {
    const exact = BY_VALUE[`${key}=${value}`]
    if (exact) return [...exact]
  }
  return [...(BY_KEY[key] ?? [])]
}

/** How many places the backfill can describe in one sentence. */
export function describeBackfill(tagged: number, skipped: number): string {
  const parts = [`Tagged ${tagged} ${tagged === 1 ? 'entry' : 'entries'}`]
  if (skipped) parts.push(`${skipped} had nothing OpenStreetMap could classify`)
  return `${parts.join(' · ')}.`
}

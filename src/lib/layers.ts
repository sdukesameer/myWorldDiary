import type { CircleLayerSpecification, LineLayerSpecification, SymbolLayerSpecification } from 'maplibre-gl'

/**
 * The three zoom tiers.
 *
 * Rather than swapping sources on a zoom event (which pops), all three layers
 * stay mounted and cross-fade via opacity interpolation. The overlapping bands
 * are deliberate: for a moment you can see a city dot dissolving into the
 * individual places inside it, which is what makes pinching in feel continuous.
 */
export const TIER = {
  countryFadeOut: [3.0, 4.4] as const,
  cityFadeIn: [3.0, 4.4] as const,
  cityFadeOut: [8.6, 10.2] as const,
  spotFadeIn: [8.6, 10.2] as const,
}

export const SOURCES = {
  countries: 'mwd-countries',
  cities: 'mwd-cities',
  spots: 'mwd-spots',
  arcs: 'mwd-arcs',
} as const

export const LAYERS = {
  arcsBase: 'mwd-arcs-base',
  arcsFlow: 'mwd-arcs-flow',
  countryGlow: 'mwd-country-glow',
  countryDot: 'mwd-country-dot',
  countryLabel: 'mwd-country-label',
  cityGlow: 'mwd-city-glow',
  cityDot: 'mwd-city-dot',
  cityLabel: 'mwd-city-label',
  spotGlow: 'mwd-spot-glow',
  spotDot: 'mwd-spot-dot',
  spotLabel: 'mwd-spot-label',
} as const

/** Every layer that should respond to a tap. Ordered most-specific first. */
export const INTERACTIVE_LAYERS = [
  LAYERS.spotDot,
  LAYERS.cityDot,
  LAYERS.countryDot,
] as const

// Exactly one font per stack. MapLibre joins a multi-entry `text-font` array
// into a single comma-separated fontstack in the glyph URL, and OpenFreeMap
// serves each face separately — a fallback list 404s and silently drops every
// label. The positron style itself uses single-entry arrays for this reason.
const FONT_BOLD = ['Noto Sans Bold']
const FONT_REGULAR = ['Noto Sans Regular']

const GOLD = '#fbbf24'
const CYAN = '#38bdf8'
const WHITE = '#e8ecf7'

/**
 * Fades a layer in or out across a zoom band.
 *
 * `max` is baked into the interpolate's output stops rather than applied by
 * multiplying the result: MapLibre requires a `zoom` expression to be the
 * direct input of a top-level `interpolate`/`step`, and rejects the whole layer
 * if it is nested inside arithmetic.
 */
function fadeIn([from, to]: readonly [number, number], max = 1) {
  return ['interpolate', ['linear'], ['zoom'], from, 0, to, max] as unknown as number
}
function fadeOut([from, to]: readonly [number, number], max = 1) {
  return ['interpolate', ['linear'], ['zoom'], from, max, to, 0] as unknown as number
}
/** Fades in, holds, then fades out — the shape the middle (city) tier needs. */
function fadeBand(
  [inFrom, inTo]: readonly [number, number],
  [outFrom, outTo]: readonly [number, number],
  max = 1,
) {
  return [
    'interpolate',
    ['linear'],
    ['zoom'],
    inFrom,
    0,
    inTo,
    max,
    outFrom,
    max,
    outTo,
    0,
  ] as unknown as number
}

/** Dot size grows with how often you went there, damped by sqrt so one
 *  heavily-visited city does not dwarf everything else. */
function sizeByVisits(base: number, scale: number) {
  return [
    'interpolate',
    ['linear'],
    ['sqrt', ['coalesce', ['get', 'visitCount'], 1]],
    1,
    base,
    8,
    base + scale,
  ] as unknown as number
}

export function countryLayers(): [CircleLayerSpecification, CircleLayerSpecification, SymbolLayerSpecification] {
  return [
    {
      id: LAYERS.countryGlow,
      type: 'circle',
      source: SOURCES.countries,
      paint: {
        'circle-radius': sizeByVisits(14, 16),
        'circle-color': CYAN,
        'circle-blur': 1,
        'circle-opacity': fadeOut(TIER.countryFadeOut, 0.45),
      },
    },
    {
      id: LAYERS.countryDot,
      type: 'circle',
      source: SOURCES.countries,
      paint: {
        'circle-radius': sizeByVisits(5, 5),
        'circle-color': WHITE,
        'circle-stroke-color': CYAN,
        'circle-stroke-width': 2,
        'circle-opacity': fadeOut(TIER.countryFadeOut),
        'circle-stroke-opacity': fadeOut(TIER.countryFadeOut),
      },
    },
    {
      id: LAYERS.countryLabel,
      type: 'symbol',
      source: SOURCES.countries,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': FONT_BOLD,
        'text-size': 13,
        'text-offset': [0, 1.6],
        'text-anchor': 'top',
        'text-allow-overlap': false,
        'text-padding': 6,
      },
      paint: {
        'text-color': WHITE,
        'text-halo-color': '#05070f',
        'text-halo-width': 1.4,
        'text-opacity': fadeOut(TIER.countryFadeOut),
      },
    },
  ]
}

export function cityLayers(): [CircleLayerSpecification, CircleLayerSpecification, SymbolLayerSpecification] {
  const visible = fadeBand(TIER.cityFadeIn, TIER.cityFadeOut)

  return [
    {
      id: LAYERS.cityGlow,
      type: 'circle',
      source: SOURCES.cities,
      paint: {
        'circle-radius': sizeByVisits(12, 14),
        'circle-color': CYAN,
        'circle-blur': 1,
        'circle-opacity': fadeBand(TIER.cityFadeIn, TIER.cityFadeOut, 0.4),
      },
    },
    {
      id: LAYERS.cityDot,
      type: 'circle',
      source: SOURCES.cities,
      paint: {
        'circle-radius': sizeByVisits(5, 4),
        'circle-color': WHITE,
        'circle-stroke-color': CYAN,
        'circle-stroke-width': 2,
        'circle-opacity': visible,
        'circle-stroke-opacity': visible,
      },
    },
    {
      id: LAYERS.cityLabel,
      type: 'symbol',
      source: SOURCES.cities,
      layout: {
        'text-field': [
          'format',
          ['get', 'name'],
          { 'text-font': ['literal', FONT_BOLD], 'font-scale': 1 },
          '\n',
          {},
          ['get', 'sublabel'],
          { 'text-font': ['literal', FONT_REGULAR], 'font-scale': 0.8 },
        ],
        'text-size': 13,
        'text-font': FONT_BOLD,
        'text-offset': [0, 1.4],
        'text-anchor': 'top',
        'text-padding': 6,
        'text-line-height': 1.2,
      },
      paint: {
        'text-color': WHITE,
        'text-halo-color': '#05070f',
        'text-halo-width': 1.4,
        'text-opacity': visible,
      },
    },
  ]
}

export function spotLayers(): [CircleLayerSpecification, CircleLayerSpecification, SymbolLayerSpecification] {
  const visible = fadeIn(TIER.spotFadeIn)

  return [
    {
      id: LAYERS.spotGlow,
      type: 'circle',
      source: SOURCES.spots,
      paint: {
        'circle-radius': 16,
        'circle-color': GOLD,
        'circle-blur': 1,
        'circle-opacity': fadeIn(TIER.spotFadeIn, 0.35),
      },
    },
    {
      id: LAYERS.spotDot,
      type: 'circle',
      source: SOURCES.spots,
      paint: {
        'circle-radius': 6,
        'circle-color': GOLD,
        'circle-stroke-color': '#05070f',
        'circle-stroke-width': 2,
        'circle-opacity': visible,
        'circle-stroke-opacity': visible,
      },
    },
    {
      id: LAYERS.spotLabel,
      type: 'symbol',
      source: SOURCES.spots,
      layout: {
        // Two lines: the place, then the date it was visited — the
        // "13/01/2026 Jantar Mantar" view you get once you pinch all the way in.
        'text-field': [
          'format',
          ['get', 'name'],
          { 'text-font': ['literal', FONT_BOLD], 'font-scale': 1 },
          '\n',
          {},
          ['get', 'sublabel'],
          { 'text-font': ['literal', FONT_REGULAR], 'font-scale': 0.82 },
        ],
        'text-size': 13,
        'text-font': FONT_BOLD,
        'text-offset': [0, 1.2],
        'text-anchor': 'top',
        'text-padding': 4,
        'text-line-height': 1.25,
        'text-optional': true,
      },
      paint: {
        'text-color': WHITE,
        'text-halo-color': '#05070f',
        'text-halo-width': 1.4,
        'text-opacity': visible,
      },
    },
  ]
}

/**
 * The journey lines.
 *
 * Two passes over the same source: a dim continuous trail so the whole route is
 * always legible, and a brighter dashed pass whose offset is advanced each
 * frame to give the arcs a direction of travel.
 */
export function arcLayers(): [LineLayerSpecification, LineLayerSpecification] {
  const width = [
    'interpolate',
    ['linear'],
    ['zoom'],
    0,
    0.8,
    3,
    1.4,
    8,
    2.2,
  ] as unknown as number

  return [
    {
      id: LAYERS.arcsBase,
      type: 'line',
      source: SOURCES.arcs,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], CYAN] as unknown as string,
        'line-width': width,
        'line-opacity': 0.28,
        'line-blur': 0.4,
      },
    },
    {
      id: LAYERS.arcsFlow,
      type: 'line',
      source: SOURCES.arcs,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], CYAN] as unknown as string,
        'line-width': width,
        'line-opacity': 0.9,
        'line-dasharray': [0, 4, 3, 0],
      },
    },
  ]
}

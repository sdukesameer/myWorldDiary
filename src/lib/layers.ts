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
  wishes: 'mwd-wishes',
} as const

export const LAYERS = {
  arcsCasing: 'mwd-arcs-casing',
  arcsLine: 'mwd-arcs-line',
  countryGlow: 'mwd-country-glow',
  countryDot: 'mwd-country-dot',
  countryLabel: 'mwd-country-label',
  cityGlow: 'mwd-city-glow',
  cityDot: 'mwd-city-dot',
  cityLabel: 'mwd-city-label',
  spotGlow: 'mwd-spot-glow',
  spotDot: 'mwd-spot-dot',
  spotLabel: 'mwd-spot-label',
  wishGlow: 'mwd-wish-glow',
  wishDot: 'mwd-wish-dot',
  wishLabel: 'mwd-wish-label',
} as const

/** Every layer that should respond to a tap. Ordered most-specific first. */
export const INTERACTIVE_LAYERS = [
  LAYERS.wishDot,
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

export type MapTheme = 'light' | 'dark'

/**
 * Per-theme marker and label colours.
 *
 * On the light basemap the markers have to hold their own over three very
 * different grounds — warm land, green parkland and blue sea — so the dot
 * carries the saturated colour and the ring is white. White is the one hue none
 * of those grounds supply, which is what keeps a pin findable anywhere on the
 * sphere.
 *
 * The dark basemap inverts that: a white ring against near-black land is louder
 * than the pin it surrounds, so the ring becomes the background colour and the
 * bright step of each hue moves to the dot. Labels swap with it — ink and halo
 * trade places rather than both getting darker.
 */
const PALETTE: Record<
  MapTheme,
  {
    gold: string
    goldGlow: string
    blue: string
    blueGlow: string
    ring: string
    labelInk: string
    labelHalo: string
    arcLine: string
    arcCasing: string
    wish: string
    wishGlow: string
  }
> = {
  light: {
    gold: '#f59e0b',
    goldGlow: '#fbbf24',
    blue: '#0270c4',
    blueGlow: '#38bdf8',
    ring: '#ffffff',
    labelInk: '#0b1220',
    labelHalo: '#ffffff',
    // A touch deeper than sky-400 so it still separates from the pale ocean it
    // crosses, while reading unmistakably as light blue.
    arcLine: '#2fa8e8',
    arcCasing: '#ffffff',
    // Somewhere you want to go, not somewhere you have been — a different hue
    // entirely, so the two can never be confused at a glance.
    wish: '#a78bfa',
    wishGlow: '#c4b5fd',
  },
  dark: {
    gold: '#fbbf24',
    goldGlow: '#f59e0b',
    blue: '#38bdf8',
    blueGlow: '#0ea5e9',
    ring: '#0a0f1c',
    labelInk: '#f1f5fd',
    labelHalo: '#05070f',
    arcLine: '#7dd3fc',
    arcCasing: '#05070f',
    wish: '#c4b5fd',
    wishGlow: '#a78bfa',
  },
}

const LABEL_HALO_WIDTH = 2.1

/**
 * Ring thickness. A hairline outline disappears at the DPR-limited pixel ratio
 * the phone renders at (see renderPixelRatio), so this is deliberately heavy.
 */
const RING_WIDTH = 3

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

export function countryLayers(theme: MapTheme): [CircleLayerSpecification, CircleLayerSpecification, SymbolLayerSpecification] {
  const C = PALETTE[theme]

  return [
    {
      id: LAYERS.countryGlow,
      type: 'circle',
      source: SOURCES.countries,
      paint: {
        'circle-radius': sizeByVisits(22, 20),
        'circle-color': C.blueGlow,
        'circle-blur': 1,
        'circle-opacity': fadeOut(TIER.countryFadeOut, 0.4),
      },
    },
    {
      id: LAYERS.countryDot,
      type: 'circle',
      source: SOURCES.countries,
      paint: {
        // This is the first thing you see when the app opens, on a globe that
        // may be showing a whole hemisphere — at the old 5px it was a speck.
        'circle-radius': sizeByVisits(10, 7),
        'circle-color': C.blue,
        'circle-stroke-color': C.ring,
        'circle-stroke-width': RING_WIDTH,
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
        'text-size': 15,
        'text-offset': [0, 1.5],
        'text-anchor': 'top',
        'text-allow-overlap': false,
        'text-padding': 6,
      },
      paint: {
        'text-color': C.labelInk,
        'text-halo-color': C.labelHalo,
        'text-halo-width': LABEL_HALO_WIDTH,
        'text-opacity': fadeOut(TIER.countryFadeOut),
      },
    },
  ]
}

export function cityLayers(theme: MapTheme): [CircleLayerSpecification, CircleLayerSpecification, SymbolLayerSpecification] {
  const C = PALETTE[theme]
  const visible = fadeBand(TIER.cityFadeIn, TIER.cityFadeOut)

  return [
    {
      id: LAYERS.cityGlow,
      type: 'circle',
      source: SOURCES.cities,
      paint: {
        'circle-radius': sizeByVisits(19, 16),
        'circle-color': C.blueGlow,
        'circle-blur': 1,
        'circle-opacity': fadeBand(TIER.cityFadeIn, TIER.cityFadeOut, 0.36),
      },
    },
    {
      id: LAYERS.cityDot,
      type: 'circle',
      source: SOURCES.cities,
      paint: {
        'circle-radius': sizeByVisits(9.5, 6),
        'circle-color': C.blue,
        'circle-stroke-color': C.ring,
        'circle-stroke-width': RING_WIDTH,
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
        'text-size': 14.5,
        'text-font': FONT_BOLD,
        'text-offset': [0, 1.3],
        'text-anchor': 'top',
        'text-padding': 6,
        'text-line-height': 1.2,
      },
      paint: {
        'text-color': C.labelInk,
        'text-halo-color': C.labelHalo,
        'text-halo-width': LABEL_HALO_WIDTH,
        'text-opacity': visible,
      },
    },
  ]
}

export function spotLayers(theme: MapTheme): [CircleLayerSpecification, CircleLayerSpecification, SymbolLayerSpecification] {
  const C = PALETTE[theme]
  const visible = fadeIn(TIER.spotFadeIn)

  return [
    {
      id: LAYERS.spotGlow,
      type: 'circle',
      source: SOURCES.spots,
      paint: {
        'circle-radius': sizeByVisits(22, 12),
        'circle-color': C.goldGlow,
        'circle-blur': 1,
        'circle-opacity': fadeIn(TIER.spotFadeIn, 0.34),
      },
    },
    {
      id: LAYERS.spotDot,
      type: 'circle',
      source: SOURCES.spots,
      paint: {
        'circle-radius': sizeByVisits(9.5, 5),
        'circle-color': C.gold,
        // A white ring, not the old near-black one: at street zoom the basemap
        // under a pin is pale, and dark-on-pale made the gold look muddy.
        'circle-stroke-color': C.ring,
        'circle-stroke-width': RING_WIDTH,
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
        'text-size': 14,
        'text-font': FONT_BOLD,
        'text-offset': [0, 1.15],
        'text-anchor': 'top',
        'text-padding': 4,
        'text-line-height': 1.25,
        'text-optional': true,
      },
      paint: {
        'text-color': C.labelInk,
        'text-halo-color': C.labelHalo,
        'text-halo-width': LABEL_HALO_WIDTH,
        'text-opacity': visible,
      },
    },
  ]
}

/**
 * Somewhere you want to go.
 *
 * Unlike the three visited tiers these do not fade in and out by zoom: a
 * wishlist has no country/city/place hierarchy to resolve through, and the whole
 * point of pinning one is that you see it from far out, next to where you have
 * already been. A hollow dot with a violet ring says "not yet" without needing a
 * legend — visited places are all solid fills.
 */
export function wishLayers(
  theme: MapTheme,
): [CircleLayerSpecification, CircleLayerSpecification, SymbolLayerSpecification] {
  const C = PALETTE[theme]

  return [
    {
      id: LAYERS.wishGlow,
      type: 'circle',
      source: SOURCES.wishes,
      paint: {
        'circle-radius': 18,
        'circle-color': C.wishGlow,
        'circle-blur': 1,
        'circle-opacity': 0.35,
      },
    },
    {
      id: LAYERS.wishDot,
      type: 'circle',
      source: SOURCES.wishes,
      paint: {
        'circle-radius': 8.5,
        // Hollow: the ring carries the colour and the centre shows the map, so
        // an unvisited pin never reads as a visited one.
        'circle-color': C.arcCasing,
        'circle-opacity': 0.85,
        'circle-stroke-color': C.wish,
        'circle-stroke-width': 3.5,
      },
    },
    {
      id: LAYERS.wishLabel,
      type: 'symbol',
      source: SOURCES.wishes,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': FONT_BOLD,
        'text-size': 13.5,
        'text-offset': [0, 1.2],
        'text-anchor': 'top',
        'text-padding': 6,
        'text-optional': true,
      },
      paint: {
        'text-color': C.labelInk,
        'text-halo-color': C.labelHalo,
        'text-halo-width': LABEL_HALO_WIDTH,
      },
    },
  ]
}

/**
 * The journey lines: one solid light-blue arc per hop.
 *
 * Two passes over the same source, which is how a road is drawn on any real map
 * and for the same reason — one colour cannot stay visible across everything it
 * crosses. A casing separates the line from dark sea and green parkland, and the
 * line itself sits on top.
 *
 * There is deliberately no dashed, marching third pass any more. A dash cycle
 * advanced every frame kept the GPU awake permanently for decoration, and a
 * moving line reads as "loading" rather than as a route. The arcs already carry
 * their direction of travel in their curve.
 */
export function arcLayers(theme: MapTheme): [LineLayerSpecification, LineLayerSpecification] {
  const C = PALETTE[theme]
  // Roughly doubled from the original hairline. At globe zoom these lines are
  // the diary's main visual, and 0.8px of them was invisible on a laptop.
  const width = [
    'interpolate',
    ['linear'],
    ['zoom'],
    0,
    1.8,
    3,
    2.6,
    8,
    3.6,
  ] as unknown as number

  const casingWidth = [
    'interpolate',
    ['linear'],
    ['zoom'],
    0,
    3.8,
    3,
    5,
    8,
    6.6,
  ] as unknown as number

  // Every arc is the same light blue, so the routes read as one network rather
  // than as a palette. Trips still carry a `color` on the feature and the panel
  // still shows which trip a visit belonged to — swap this for
  //   ['coalesce', ['get', 'color'], C.arcLine]
  // to colour the lines per trip again.
  const color = C.arcLine

  return [
    {
      id: LAYERS.arcsCasing,
      type: 'line',
      source: SOURCES.arcs,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': C.arcCasing,
        'line-width': casingWidth,
        'line-opacity': 0.6,
        'line-blur': 0.6,
      },
    },
    {
      id: LAYERS.arcsLine,
      type: 'line',
      source: SOURCES.arcs,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': color,
        'line-width': width,
        'line-opacity': 0.95,
      },
    },
  ]
}

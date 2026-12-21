import { useEffect, useRef, useCallback } from 'react'
import maplibregl from 'maplibre-gl'
import type { AtlasGeo, GlobeTier } from '@/lib/atlas'
import {
  INTERACTIVE_LAYERS,
  LAYERS,
  SOURCES,
  arcLayers,
  cityLayers,
  countryLayers,
  pinLayers,
  legEndLayers,
  peakOpacity,
  spotLayers,
  wishLayers,
} from '@/lib/layers'
import type { MapTheme } from '@/lib/layers'
import { IconMinus, IconPlus } from '@/components/icons'
import {
  containSafariGestures,
  isTouchDevice,
  prefersReducedMotion,
  renderPixelRatio,
  startRafLoop,
} from '@/lib/viewport'

// Free OSM vector tiles: no API key, no registration, no request cap. Nothing
// here is a credential, which is why the tile host is the one entry allowed in
// the page's connect-src CSP.
//
// `liberty` rather than `positron`: positron paints the sea the same grey as the
// land, so from far out the globe read as one flat pebble. Liberty is the
// Google-Maps-shaped palette — blue water, green parks, warm land — which is
// what makes the sphere legible as a planet before any of your pins load.
//
// Both styles here come from the same host and the same Noto Sans glyph
// endpoint, so our own label layers survive a switch between them unchanged.
export const STYLE_URLS: Record<MapTheme, string> = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
}

/**
 * Google Earth's ocean is not one flat blue: it deepens as you pull away from
 * the surface. Interpolating by zoom gives the same read — a deep sea from
 * orbit, a pale lake-and-river blue once you are down among the streets, where
 * a saturated fill would drown the road network.
 */
const WATER_BLUE: Record<MapTheme, unknown> = {
  light: ['interpolate', ['linear'], ['zoom'], 0, '#5b93c4', 3, '#74a9d4', 6, '#95c4e2', 11, '#aed6ef'],
  // The dark style paints the sea the same near-black as the land. Keeping it
  // recognisably blue — just a deep, unlit blue — is what stops the dark globe
  // from becoming an undifferentiated silhouette.
  dark: ['interpolate', ['linear'], ['zoom'], 0, '#0d2a44', 3, '#12385a', 6, '#14415f', 11, '#173f57'],
}

/** What the globe looks like before, or without, any tiles. See `tintBasemap`. */
const EMPTY_SPHERE: Record<MapTheme, string> = {
  light: '#5b93c4',
  dark: '#0d2a44',
}

/** Rivers and canals, which are separate line layers from the sea fill. */
const WATERWAY: Record<MapTheme, string> = {
  light: '#7fb3d5',
  dark: '#1d4a68',
}

/**
 * The Natural Earth raster is what gives the continents their greens and browns
 * at globe zoom. Carrying more of it than the style's own 0.6 is what makes the
 * light basemap read the way Google Earth's map view does; on the dark basemap
 * it has to be pulled *down* instead, because a full-colour daylight raster
 * over near-black land is the one thing that would break the illusion.
 */
const TERRAIN_RASTER: Record<MapTheme, unknown> = {
  light: ['interpolate', ['exponential', 1.5], ['zoom'], 0, 0.92, 6, 0.1],
  dark: ['interpolate', ['exponential', 1.5], ['zoom'], 0, 0.18, 6, 0.04],
}

/**
 * Retints the basemap once its own layers exist.
 *
 * Editing paint properties rather than shipping a forked style JSON keeps us on
 * the upstream style — it stays maintained, and a new road classification or
 * label layer arrives without us having to merge anything. Every lookup is
 * guarded because the style is fetched at runtime and may be revised upstream,
 * and because the two themes are different styles with different layer sets.
 */
function tintBasemap(map: maplibregl.Map, theme: MapTheme) {
  /**
   * The colour the sphere is when it has no tiles.
   *
   * The `background` layer is not data-driven: it paints whether or not a single
   * vector tile arrived. Liberty's own background is near-white, which is exactly
   * the "white sphere with my pins on it" you get when the tile CDN is unreachable
   * — the map was not broken, it was empty, but it did not look empty.
   *
   * Painting it the deep-ocean blue means a tile-less globe degrades into an
   * unlabelled blue planet carrying your places. Still wrong, but legibly wrong,
   * and it costs nothing when the tiles do arrive because land covers it.
   */
  if (map.getLayer('background')) {
    map.setPaintProperty('background', 'background-color', EMPTY_SPHERE[theme])
  }

  if (map.getLayer('water')) {
    map.setPaintProperty('water', 'fill-color', WATER_BLUE[theme] as string)
  }
  for (const id of ['waterway', 'waterway_river', 'waterway_other', 'waterway_tunnel']) {
    if (map.getLayer(id)) map.setPaintProperty(id, 'line-color', WATERWAY[theme])
  }
  if (map.getLayer('natural_earth')) {
    map.setPaintProperty('natural_earth', 'raster-opacity', TERRAIN_RASTER[theme] as number)
  }
}

/** Space and atmosphere. Only the rim differs; space itself is dark either way. */
const SKY: Record<MapTheme, maplibregl.SkySpecification> = {
  light: {
    // The pale band at the edge of the sphere is the whole reason Earth looks
    // like Earth and not like a printed map wrapped round a ball.
    'sky-color': '#08111f',
    'sky-horizon-blend': 0.55,
    'horizon-color': '#9fccec',
    'horizon-fog-blend': 0.7,
    'fog-color': '#dceaf5',
    'fog-ground-blend': 0.05,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.6, 8, 0],
  },
  dark: {
    'sky-color': '#02040a',
    'sky-horizon-blend': 0.5,
    'horizon-color': '#1e4a6b',
    'horizon-fog-blend': 0.75,
    'fog-color': '#0a1524',
    'fog-ground-blend': 0.05,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.6, 8, 0],
  },
}

export interface SelectedFeature {
  tier: 'country' | 'city' | 'spot' | 'wish'
  id: string
  name: string
  lng: number
  lat: number
}

/** One leg of a journey — the thing you get by tapping a line. */
export interface SelectedLeg {
  /** The arc feature's own id, `<visitId>-><visitId>`. */
  id: string
  fromId: string
  toId: string
  fromName: string
  toName: string
  fromLng: number
  fromLat: number
  toLng: number
  toLat: number
  km: number
  /** Unix seconds of the arriving visit. */
  at: number
}

interface MapGlobeProps {
  geo: AtlasGeo | null
  selected: SelectedFeature | null
  onSelect: (feature: SelectedFeature | null) => void
  /**
   * Bumped to send the camera back to the landing view. A counter rather than a
   * boolean so pressing the wordmark twice works the second time too.
   */
  homeSignal: number
  /**
   * Called when the WebGL context is lost, or when the basemap fails to load.
   *
   * The route responds by remounting this component with a fresh key. A lost
   * context cannot be repaired in place — every buffer, texture and program the
   * map built is gone — so the honest recovery is to build a new map.
   */
  onCrash?: (reason: 'context-lost' | 'style-failed') => void
  /** The journey line currently highlighted, if any. */
  leg: SelectedLeg | null
  onSelectLeg: (leg: SelectedLeg | null) => void
  onLongPress?: (lngLat: { lng: number; lat: number }) => void
  /** Unix seconds. Features later than this are hidden. null shows everything. */
  timeCutoff: number | null
  showArcs: boolean
  /** Draw only this tier, at every zoom. null lets the zoom decide. */
  tier: GlobeTier | null
  /** Brings an area into view whenever `key` changes to a new value. */
  focus: { key: string; bounds: [[number, number], [number, number]] } | null
  /** Shrinks the usable map area so flyTo centres above an open bottom sheet. */
  bottomInset: number
  /** Swaps the basemap and the marker palette together. */
  theme: MapTheme
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

/**
 * The view the app opens on, and the one the wordmark returns you to.
 *
 * Defined once so "home" is literally the same camera as the first paint — a reset
 * that lands somewhere subtly different from where you started is not a reset.
 */
const INITIAL_VIEW = { center: [78, 22] as [number, number], zoom: 1.6 }

/** Which tier each tappable dot belongs to. */
const TIER_OF_DOT: Partial<Record<string, GlobeTier>> = {
  [LAYERS.countryDot]: 'countries',
  [LAYERS.cityDot]: 'cities',
  [LAYERS.spotDot]: 'spots',
}

/** The two passes that draw every line, and share the timeline filter. */
const ARC_LAYERS = [LAYERS.arcsCasing, LAYERS.arcsLine] as const

/** Those two plus the highlight pass, which shows and hides with them but keeps
 *  its own filter (the selected leg's id, not the timeline). */
const ALL_ARC_LAYERS = [...ARC_LAYERS, LAYERS.arcsPicked] as const

export default function MapGlobe({
  geo,
  selected,
  onSelect,
  homeSignal,
  onCrash,
  leg,
  onSelectLeg,
  onLongPress,
  timeCutoff,
  showArcs,
  tier,
  focus,
  bottomInset,
  theme,
}: MapGlobeProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const readyRef = useRef(false)
  const lastInteractionRef = useRef(0)
  const geoRef = useRef(geo)
  geoRef.current = geo
  // Read inside callbacks that must not be re-created when the theme changes —
  // the init effect deliberately runs once, and re-running it would rebuild the
  // whole map (and lose the user's camera position) on every toggle.
  const themeRef = useRef(theme)
  themeRef.current = theme
  // The click handler is installed once, in an effect with no dependencies, so
  // it must read this through a ref rather than closing over the prop.
  const onSelectLegRef = useRef(onSelectLeg)
  onSelectLegRef.current = onSelectLeg
  const onCrashRef = useRef(onCrash)
  onCrashRef.current = onCrash
  /** Re-applies projection, sky, retint and our layers after a style swap. */
  const dressStyleRef = useRef<(() => void) | null>(null)
  const timeCutoffRef = useRef(timeCutoff)
  timeCutoffRef.current = timeCutoff
  const showArcsRef = useRef(showArcs)
  showArcsRef.current = showArcs
  const tierRef = useRef(tier)
  tierRef.current = tier

  const applySources = useCallback((map: maplibregl.Map) => {
    const data = geoRef.current
    const mapTheme = themeRef.current

    const ensure = (id: string, features: GeoJSON.FeatureCollection) => {
      const existing = map.getSource(id) as maplibregl.GeoJSONSource | undefined
      if (existing) existing.setData(features)
      else map.addSource(id, { type: 'geojson', data: features })
    }

    ensure(SOURCES.arcs, data?.arcs ?? EMPTY)
    ensure(SOURCES.countries, data?.countries ?? EMPTY)
    ensure(SOURCES.cities, data?.cities ?? EMPTY)
    ensure(SOURCES.spots, data?.spots ?? EMPTY)
    ensure(SOURCES.wishes, data?.wishes ?? EMPTY)
    ensure(SOURCES.pins, data?.pins ?? EMPTY)
    // Populated only while a journey line is selected. Created up front so the
    // layers that read it can be added once, with everything else.
    ensure(SOURCES.legEnds, EMPTY)

    // MapLibre resolves label collisions by layer order — the *earlier* layer
    // wins and the loser is simply not drawn. Appending our labels after the
    // basemap's would silently lose "New Delhi" to the basemap's own "India".
    // Inserting them ahead of the first basemap symbol layer gives your places
    // priority over the background world, which is the right way round.
    const firstSymbolId = map.getStyle().layers?.find((l) => l.type === 'symbol')?.id

    // Arcs and dots go on top, so a marker is never buried under basemap paint.
    const onTop = [
      ...arcLayers(mapTheme),
      ...countryLayers(mapTheme),
      ...cityLayers(mapTheme),
      ...spotLayers(mapTheme),
      ...wishLayers(mapTheme),
      ...pinLayers(mapTheme),
      // Last, so the selected leg's rings sit above every marker.
      ...legEndLayers(mapTheme),
    ]

    for (const spec of onTop) {
      if (map.getLayer(spec.id)) continue
      const isLabel = spec.type === 'symbol'
      map.addLayer(
        spec as maplibregl.LayerSpecification,
        isLabel && firstSymbolId ? firstSymbolId : undefined,
      )
    }
  }, [])

  // --- init -----------------------------------------------------------------
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const reduceMotion = prefersReducedMotion()

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URLS[themeRef.current],
      center: INITIAL_VIEW.center,
      zoom: INITIAL_VIEW.zoom,
      minZoom: 0.4,
      maxZoom: 18,
      // The 13 Pro Max reports DPR 3; rendering a sphere at 2.25x the fragment
      // count buys nothing visible and costs a third of the frame rate.
      pixelRatio: renderPixelRatio(),
      attributionControl: { compact: true },
      // Tilting a globe with one finger is easy to trigger by accident while
      // panning, and rarely what you wanted.
      pitchWithRotate: false,
      dragRotate: !isTouchDevice(),
      maxPitch: 60,
      fadeDuration: 200,
      // Lets the tab reclaim GPU memory instead of being killed by iOS.
      refreshExpiredTiles: false,
    })

    mapRef.current = map

    // Deliberately no NavigationControl: its zoom buttons land in the same
    // bottom-right corner as the add-place button, and pinch (touch), scroll
    // (desktop) and double-tap already cover zooming everywhere.
    map.touchZoomRotate.enable({ around: 'center' })
    // Two-finger drag to tilt stays available; one finger always pans.
    map.touchPitch.enable()

    // Everything the basemap style does not own: the globe projection, the
    // atmosphere, our retint and our own layers. Called on first load and again
    // after every setStyle, because setStyle discards all four.
    const dressStyle = () => {
      map.setProjection({ type: 'globe' })
      map.setSky(SKY[themeRef.current])
      tintBasemap(map, themeRef.current)
      applySources(map)
      // The scrubber position and the arcs toggle live in React state, and the
      // effects that push them down will not re-fire for a style swap — so they
      // are re-applied here or the map silently reverts to "show everything".
      applyTimeFilter(map, timeCutoffRef.current)
      applyArcVisibility(map, showArcsRef.current)
      applyTier(map, tierRef.current, themeRef.current)
      readyRef.current = true
    }

    map.on('load', () => {
      dressStyle()
      map.resize()
    })

    /**
     * The safety net for the above.
     *
     * `load` fires once, and only if the style reaches a fully loaded state. A
     * slow or failed sprite or glyph fetch can leave a perfectly usable map that
     * never emits it — and because everything of ours is attached in that one
     * handler, the symptom was an intermittently blank globe with the basemap
     * present and not one pin on it.
     *
     * `styledata` fires on every style change including the initial one, so this
     * catches that case. It is guarded on a layer of ours being absent, which
     * makes it idempotent: dressStyle itself fires styledata by adding layers,
     * and without the guard that would recurse.
     */
    map.on('styledata', () => {
      if (!map.getLayer(LAYERS.countryDot)) dressStyle()
    })

    dressStyleRef.current = dressStyle

    // A handle for poking at projection, layers and paint properties from the
    // console. Stripped from production builds by the `import.meta.env.DEV`
    // guard, which Vite resolves to `false` and then dead-code-eliminates.
    if (import.meta.env.DEV) {
      ;(window as unknown as { __mwdMap?: maplibregl.Map }).__mwdMap = map
    }

    // MapLibre reports style problems (a bad expression, a missing sprite) on
    // this event and nowhere else — without a listener they are swallowed and
    // the symptom is a layer that simply never draws.
    map.on('error', (e) => console.error('[globe] maplibre error', e.error?.message ?? e))

    /**
     * The basemap could not be drawn.
     *
     * This is the "white sphere with my pins on it" failure: our own GeoJSON layers
     * are local and always render, while the basemap is 40MB of vector tiles from a
     * free CDN. When those fail — flaky phone signal, a captive portal, the CDN
     * having a moment — MapLibre paints nothing underneath and the globe looks
     * broken rather than offline.
     *
     * Tile errors are counted rather than acted on immediately: a handful of failed
     * tiles at the edge of the viewport is normal and self-heals on the next pan.
     * A style-level failure, or tiles failing in bulk, is not.
     */
    let tileErrors = 0
    map.on('error', (e) => {
      const status = (e as { error?: { status?: number } }).error?.status
      const message = e.error?.message ?? ''
      // 404s on individual tiles are routine at high zoom over ocean.
      if (status === 404) return
      tileErrors += 1
      if (tileErrors === 12 || /style/i.test(message)) {
        console.warn('[map] basemap failing to load', { tileErrors, message })
        onCrashRef.current?.('style-failed')
      }
    })

    /**
     * The basemap style asks for sprite images we do not ship.
     *
     * OpenFreeMap's liberty style references a `wood-pattern` fill that its sprite
     * sheet does not always serve, and MapLibre logs a warning per missing image
     * forever. A 1x1 transparent pixel answers the request once and silences it —
     * the pattern is decorative hatching on forest polygons, and its absence is
     * invisible.
     */
    map.on('styleimagemissing', (e) => {
      const id = e.id
      if (map.hasImage(id)) return
      map.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) })
    })

    // Any deliberate interaction pauses the idle auto-rotate.
    const markInteraction = () => {
      lastInteractionRef.current = performance.now()
    }
    for (const evt of ['mousedown', 'touchstart', 'wheel', 'dragstart', 'zoomstart'] as const) {
      map.on(evt, markInteraction)
    }

    // --- pointer feedback ---------------------------------------------------
    for (const layer of INTERACTIVE_LAYERS) {
      map.on('mouseenter', layer, () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', layer, () => {
        map.getCanvas().style.cursor = ''
      })
    }

    map.on('click', (e) => {
      const hits = map.queryRenderedFeatures(e.point, {
        // A tier filtered off the map is transparent, not gone, so it is skipped here.
        layers: INTERACTIVE_LAYERS.filter((id) => {
          const dotTier = TIER_OF_DOT[id]
          return !dotTier || tierRef.current === null || dotTier === tierRef.current
        }),
      })
      const hit = hits[0]
      if (!hit) {
        onSelect(null)
        onSelectLegRef.current(null)
        return
      }
      const props = hit.properties ?? {}

      // A journey line. INTERACTIVE_LAYERS puts the arcs last, so this only
      // happens when the tap missed every marker.
      if (hit.layer.id === LAYERS.arcsCasing) {
        onSelect(null)
        onSelectLegRef.current({
          id: String(props.id ?? ''),
          fromId: String(props.fromId ?? ''),
          toId: String(props.toId ?? ''),
          fromName: String(props.fromName ?? 'there'),
          toName: String(props.toName ?? 'there'),
          fromLng: Number(props.fromLng),
          fromLat: Number(props.fromLat),
          toLng: Number(props.toLng),
          toLat: Number(props.toLat),
          km: Number(props.km ?? 0),
          at: Number(props.at ?? 0),
        })
        return
      }

      const coords = (hit.geometry as GeoJSON.Point).coordinates as [number, number]

      // Tapping one of the highlighted ends opens that place, which is the whole
      // reason the rings are tappable. The ring carries `placeId` rather than
      // `id` because its own id is "from"/"to".
      const isLegEnd = hit.layer.id === LAYERS.legEndRing
      if (isLegEnd) onSelectLegRef.current(null)

      onSelect({
        tier: isLegEnd ? 'spot' : props.tier,
        id: isLegEnd ? String(props.placeId ?? '') : props.id,
        name: props.name,
        lng: coords[0],
        lat: coords[1],
      })
    })

    // --- long-press to drop a pin ------------------------------------------
    // iOS Safari does not reliably emit `contextmenu` on a long touch, so the
    // touch equivalent of "click the map to place a pin" is wired by hand.
    let pressTimer: number | undefined
    let pressStart: { x: number; y: number } | null = null

    const clearPress = () => {
      if (pressTimer) window.clearTimeout(pressTimer)
      pressTimer = undefined
      pressStart = null
    }

    const onTouchStart = (e: maplibregl.MapTouchEvent) => {
      if (!onLongPress || e.originalEvent.touches.length !== 1) return clearPress()
      pressStart = { x: e.point.x, y: e.point.y }
      pressTimer = window.setTimeout(() => {
        onLongPress({ lng: e.lngLat.lng, lat: e.lngLat.lat })
        // A short buzz confirms the pin landed without needing to look.
        navigator.vibrate?.(12)
        clearPress()
      }, 550)
    }

    const onTouchMove = (e: maplibregl.MapTouchEvent) => {
      if (!pressStart) return
      // Moving more than a thumb-wobble means this is a pan, not a press.
      if (Math.hypot(e.point.x - pressStart.x, e.point.y - pressStart.y) > 10) clearPress()
    }

    map.on('touchstart', onTouchStart)
    map.on('touchmove', onTouchMove)
    map.on('touchend', clearPress)
    map.on('touchcancel', clearPress)
    map.on('contextmenu', (e) => onLongPress?.({ lng: e.lngLat.lng, lat: e.lngLat.lat }))

    // --- WebGL context loss -------------------------------------------------
    /**
     * The GPU took the canvas away.
     *
     * iOS Safari does this when the tab is backgrounded under memory pressure, or
     * when too many WebGL contexts exist across tabs — and a globe that renders
     * continuously while it idles is a prime candidate.
     *
     * `preventDefault` is required or the browser will not even attempt to restore
     * the context. What it will *not* do is bring back the buffers, textures and
     * shader programs this map built, so re-dressing the style in place (which is
     * what this used to do) reattaches layers to a renderer that no longer has
     * anywhere to draw them. The only honest recovery is a new map, which the route
     * does by remounting this component.
     */
    const canvas = map.getCanvas()
    const onContextLost = (e: Event) => {
      e.preventDefault()
      console.warn('[globe] WebGL context lost — asking for a fresh map')
      readyRef.current = false
      onCrashRef.current?.('context-lost')
    }
    canvas.addEventListener('webglcontextlost', onContextLost, false)

    const releaseGestures = containSafariGestures()

    // --- animation ----------------------------------------------------------
    // Only the idle auto-rotate now. The arcs used to have a dash cycle stepped
    // on every frame, which meant the GPU never idled while the app was open —
    // a real battery cost for pure decoration.
    const stopLoop = startRafLoop((delta) => {
      if (!readyRef.current || reduceMotion) return
      // A hidden tab must not keep the GPU busy. rAF is usually throttled when the
      // page is backgrounded, but iOS Safari keeps servicing it for a while during
      // the transition — long enough to spin a globe nobody is looking at, which is
      // precisely the memory pressure that gets the WebGL context reclaimed.
      if (document.hidden) return

      // Idle auto-rotate, only while zoomed out far enough to read as a globe.
      const idleFor = performance.now() - lastInteractionRef.current
      if (idleFor < 4000 || map.getZoom() > 3.2 || map.isMoving()) return
      // Degrees per millisecond — wall-clock paced, so 120Hz ProMotion and a
      // 60Hz screen rotate at the same real-world speed.
      map.setCenter([map.getCenter().lng + 0.0022 * delta, map.getCenter().lat])
    })

    // iOS fires resize on URL-bar collapse and rotation; both need a re-layout.
    const onResize = () => map.resize()
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)

    return () => {
      stopLoop()
      releaseGestures()
      clearPress()
      canvas.removeEventListener('webglcontextlost', onContextLost)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
      map.remove()
      mapRef.current = null
      readyRef.current = false
    }
    // Mount once. Data and selection are pushed in by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- theme swap -----------------------------------------------------------
  // The light and dark basemaps are two different styles, so switching means a
  // full setStyle. That throws away the projection, the sky, our retint and all
  // of our own sources and layers — hence dressStyle() again once the new style
  // has landed. The camera survives it, which is the reason to do it this way
  // rather than tearing the map down and rebuilding it.
  const appliedThemeRef = useRef(theme)
  useEffect(() => {
    const map = mapRef.current
    if (!map || appliedThemeRef.current === theme) return
    appliedThemeRef.current = theme

    readyRef.current = false
    map.setStyle(STYLE_URLS[theme], {
      // Our own sources are re-added by dressStyle; letting MapLibre try to
      // diff them across two unrelated styles is what produces "source already
      // exists" errors and half-migrated layers.
      diff: false,
    })
    map.once('styledata', () => {
      dressStyleRef.current?.()
    })
  }, [theme])

  // --- data updates ---------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    applySources(map)
  }, [geo, applySources])

  // --- timeline filter ------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    applyTimeFilter(map, timeCutoff)
  }, [timeCutoff, geo])

  // --- arc visibility -------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    applyArcVisibility(map, showArcs)
  }, [showArcs, geo])

  // --- which tier is drawn --------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    applyTier(map, tier, themeRef.current)
  }, [tier])

  // --- bringing an area into view -------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current || !focus) return
    // flyTo leaves its padding behind on the camera, and fitBounds would add its
    // own on top of the space a closed sheet no longer takes.
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 })
    map.fitBounds(focus.bounds, {
      padding: { top: 110, bottom: 200, left: 56, right: 72 },
      maxZoom: 13,
      speed: 1.1,
      essential: true,
    })
    lastInteractionRef.current = performance.now()
    // Only on a new key: a data refresh must not pull the camera back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.key])

  // --- the highlighted leg --------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return

    if (map.getLayer(LAYERS.arcsPicked)) {
      // Both halves of an antimeridian-split arc share one id, so `==` lights
      // the whole leg rather than the half you happened to tap.
      map.setFilter(LAYERS.arcsPicked, ['==', ['get', 'id'], leg?.id ?? ''] as never)
    }

    const source = map.getSource(SOURCES.legEnds) as maplibregl.GeoJSONSource | undefined
    if (!source) return
    if (!leg) {
      source.setData(EMPTY)
      return
    }

    // The coordinates come from the arc's own geometry rather than from a place
    // lookup: the arc is the thing that was tapped, and its first and last
    // vertices are by construction the two ends of the leg.
    const ends = endsOfLeg(leg)
    source.setData({
      type: 'FeatureCollection',
      features: ends.map(({ role, placeId, name, coordinates }) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates },
        properties: { role, placeId, name },
      })),
    })
  }, [leg, geo])

  // Flying to fit a tapped leg: both ends on screen at once, which is the view
  // that makes the highlight worth having.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current || !leg) return
    const ends = endsOfLeg(leg)
    if (ends.length < 2) return

    const [a, b] = [ends[0]!.coordinates, ends[1]!.coordinates]
    map.fitBounds(
      [
        [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
        [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
      ],
      {
        // Generous padding: the ring and its two-line label need room, and the
        // leg card sits over the bottom of the screen.
        padding: { top: 96, bottom: Math.max(bottomInset, 160), left: 64, right: 64 },
        maxZoom: 9,
        speed: 0.9,
        essential: true,
      },
    )
    lastInteractionRef.current = performance.now()
    // Deliberately not re-running when `bottomInset` changes: the card animating
    // in must not re-trigger the camera move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leg])

  // --- back to the landing view ---------------------------------------------
  useEffect(() => {
    // Skips the first render: the map is already there, and animating to where you
    // already are on load would look like a glitch.
    if (homeSignal === 0) return
    const map = mapRef.current
    if (!map || !readyRef.current) return
    map.flyTo({
      center: INITIAL_VIEW.center,
      zoom: INITIAL_VIEW.zoom,
      bearing: 0,
      pitch: 0,
      speed: 1.1,
      curve: 1.4,
      essential: true,
    })
    // Not marking this as an interaction: coming home is exactly when the idle
    // auto-rotate should be allowed to take over again.
  }, [homeSignal])

  // --- fly to selection -----------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !selected) return

    // Tapping a country dot should land you among its cities, and a city among
    // its places — each tap crosses exactly one tier boundary. A wish is a single
    // point like a spot, so it gets the same close-in zoom.
    const targetZoom = selected.tier === 'country' ? 5.2 : selected.tier === 'city' ? 11 : 15

    map.flyTo({
      center: [selected.lng, selected.lat],
      zoom: Math.max(map.getZoom(), targetZoom),
      // Offsets the centre upward so the place is not hidden behind the sheet.
      padding: { top: 0, bottom: bottomInset, left: 0, right: 0 },
      speed: 0.9,
      curve: 1.5,
      essential: true,
    })
    lastInteractionRef.current = performance.now()
  }, [selected, bottomInset])

  // The positioning lives on the wrapper and the sizing on the inner element,
  // so MapLibre's own `.maplibregl-map { position: relative }` (which it sets
  // on the container it is handed) can never fight our layout.
  const zoomBy = (delta: number) => {
    const map = mapRef.current
    if (!map) return
    // Round to the next whole level so repeated taps step predictably rather
    // than drifting to fractional zooms.
    const target = delta > 0 ? Math.floor(map.getZoom() + 1) : Math.ceil(map.getZoom() - 1)
    map.easeTo({ zoom: target, duration: 260 })
    lastInteractionRef.current = performance.now()
  }

  return (
    <div className="absolute inset-0 touch-none">
      <div ref={containerRef} className="h-full w-full" aria-label="Globe of visited places" />

      {/* --- zoom ---
          Rendered here rather than as a MapLibre NavigationControl so it wears
          the app's own glass styling, and stacked above the add button on the
          right where a thumb already is. Pinch and scroll still do everything
          these do; they exist for the times one hand is holding something. */}
      <div className="pointer-events-none absolute right-0 bottom-24 z-10 flex flex-col gap-1.5 p-3 px-safe">
        <button
          onClick={() => zoomBy(1)}
          aria-label="Zoom in"
          title="Zoom in"
          className="glass pointer-events-auto grid h-11 w-11 place-items-center rounded-xl text-ink active:scale-95"
        >
          <IconPlus size={22} />
        </button>
        <button
          onClick={() => zoomBy(-1)}
          aria-label="Zoom out"
          title="Zoom out"
          className="glass pointer-events-auto grid h-11 w-11 place-items-center rounded-xl text-ink active:scale-95"
        >
          <IconMinus size={22} />
        </button>
      </div>
    </div>
  )
}

/**
 * Reveals only what had already happened by `timeCutoff`.
 *
 * Applied as a MapLibre filter rather than by rebuilding the GeoJSON: the work
 * happens at render time, so dragging the scrubber stays smooth even with
 * thousands of features.
 *
 * A module-level function rather than a closure, because a theme swap has to be
 * able to re-apply it — setStyle discards every layer, and the filter set before
 * the swap goes with them.
 */
interface LegEnd {
  role: string
  placeId: string
  name: string
  coordinates: [number, number]
}

/**
 * Where a leg starts and where it ends.
 *
 * Straight off the leg, which carries both places' real coordinates. This used to
 * read the arc's own vertices back out of the source, which was wrong in a way
 * that only showed at some camera positions: a GeoJSON source is served as tiles,
 * and `querySourceFeatures` returns each line clipped to the tile it is in — so
 * the "first vertex" was whatever point the arc happened to cross into the visible
 * tile at. The destination ring was usually right and the origin ring floated
 * somewhere along the line.
 */
function endsOfLeg(leg: SelectedLeg): LegEnd[] {
  const ends: LegEnd[] = []
  if (Number.isFinite(leg.fromLng) && Number.isFinite(leg.fromLat)) {
    ends.push({
      role: 'from here',
      placeId: leg.fromId,
      name: leg.fromName,
      coordinates: [leg.fromLng, leg.fromLat],
    })
  }
  if (Number.isFinite(leg.toLng) && Number.isFinite(leg.toLat)) {
    ends.push({
      role: 'to here',
      placeId: leg.toId,
      name: leg.toName,
      coordinates: [leg.toLng, leg.toLat],
    })
  }
  return ends
}

function applyTimeFilter(map: maplibregl.Map, timeCutoff: number | null) {
  const dotFilter = timeCutoff === null ? null : ['<=', ['get', 'firstAt'], timeCutoff]
  const arcFilter = timeCutoff === null ? null : ['<=', ['get', 'at'], timeCutoff]

  for (const id of [
    LAYERS.countryGlow,
    LAYERS.countryDot,
    LAYERS.countryLabel,
    LAYERS.cityGlow,
    LAYERS.cityDot,
    LAYERS.cityLabel,
    LAYERS.spotGlow,
    LAYERS.spotDot,
    LAYERS.spotLabel,
  ]) {
    if (map.getLayer(id)) map.setFilter(id, dotFilter as never)
  }
  for (const id of ARC_LAYERS) {
    if (map.getLayer(id)) map.setFilter(id, arcFilter as never)
  }
}

/**
 * Draws one tier at every zoom, or hands the choice back to the zoom.
 *
 * By opacity rather than `visibility`: MapLibre leaves a hidden layer out of the tile
 * index that taps are looked up in, and tiles already loaded can keep that gap after
 * the layer is shown again, giving dots you can see but not open.
 *
 * Module-level for the same reason as `applyTimeFilter`: a theme swap discards the
 * layers, so this has to run again on the new ones.
 */
function applyTier(map: maplibregl.Map, tier: GlobeTier | null, theme: MapTheme) {
  const tiers = { countries: countryLayers(theme), cities: cityLayers(theme), spots: spotLayers(theme) }
  const basemapLabels = map.getStyle().layers.find((l) => l.type === 'symbol' && !l.id.startsWith('mwd-'))?.id
  for (const [name, specs] of Object.entries(tiers)) {
    for (const spec of specs) {
      if (!map.getLayer(spec.id)) continue
      // The topmost label wins a collision. With one tier on show its names are the
      // point, so they go above the basemap's; otherwise they return below them.
      if (spec.type === 'symbol') map.moveLayer(spec.id, tier === name ? undefined : basemapLabels)
      for (const [property, value] of Object.entries(spec.paint ?? {})) {
        if (!property.endsWith('opacity')) continue
        const opacity = tier === null ? value : tier === name ? peakOpacity(value) : 0
        map.setPaintProperty(spec.id, property as never, opacity as never)
      }
    }
  }
}

/** Shows or hides every pass of the journey lines together. */
function applyArcVisibility(map: maplibregl.Map, showArcs: boolean) {
  const visibility = showArcs ? 'visible' : 'none'
  for (const id of ALL_ARC_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility)
  }
}

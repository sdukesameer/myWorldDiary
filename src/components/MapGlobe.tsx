import { useEffect, useRef, useCallback } from 'react'
import maplibregl from 'maplibre-gl'
import type { AtlasGeo } from '@/lib/atlas'
import {
  INTERACTIVE_LAYERS,
  LAYERS,
  SOURCES,
  arcLayers,
  cityLayers,
  countryLayers,
  spotLayers,
} from '@/lib/layers'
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
const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron'

export interface SelectedFeature {
  tier: 'country' | 'city' | 'spot'
  id: string
  name: string
  lng: number
  lat: number
}

interface MapGlobeProps {
  geo: AtlasGeo | null
  selected: SelectedFeature | null
  onSelect: (feature: SelectedFeature | null) => void
  onLongPress?: (lngLat: { lng: number; lat: number }) => void
  /** Unix seconds. Features later than this are hidden. null shows everything. */
  timeCutoff: number | null
  showArcs: boolean
  /** Shrinks the usable map area so flyTo centres above an open bottom sheet. */
  bottomInset: number
}

/** The MapLibre "animate a line" dash cycle — gives the arcs a travel direction. */
const DASH_CYCLE: number[][] = [
  [0, 4, 3],
  [0.5, 4, 2.5],
  [1, 4, 2],
  [1.5, 4, 1.5],
  [2, 4, 1],
  [2.5, 4, 0.5],
  [3, 4, 0],
  [0, 0.5, 3, 3.5],
  [0, 1, 3, 3],
  [0, 1.5, 3, 2.5],
  [0, 2, 3, 2],
  [0, 2.5, 3, 1.5],
  [0, 3, 3, 1],
  [0, 3.5, 3, 0.5],
]

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

export default function MapGlobe({
  geo,
  selected,
  onSelect,
  onLongPress,
  timeCutoff,
  showArcs,
  bottomInset,
}: MapGlobeProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const readyRef = useRef(false)
  const lastInteractionRef = useRef(0)
  const geoRef = useRef(geo)
  geoRef.current = geo

  const applySources = useCallback((map: maplibregl.Map) => {
    const data = geoRef.current

    const ensure = (id: string, features: GeoJSON.FeatureCollection) => {
      const existing = map.getSource(id) as maplibregl.GeoJSONSource | undefined
      if (existing) existing.setData(features)
      else map.addSource(id, { type: 'geojson', data: features })
    }

    ensure(SOURCES.arcs, data?.arcs ?? EMPTY)
    ensure(SOURCES.countries, data?.countries ?? EMPTY)
    ensure(SOURCES.cities, data?.cities ?? EMPTY)
    ensure(SOURCES.spots, data?.spots ?? EMPTY)

    // MapLibre resolves label collisions by layer order — the *earlier* layer
    // wins and the loser is simply not drawn. Appending our labels after the
    // basemap's would silently lose "New Delhi" to the basemap's own "India".
    // Inserting them ahead of the first basemap symbol layer gives your places
    // priority over the background world, which is the right way round.
    const firstSymbolId = map.getStyle().layers?.find((l) => l.type === 'symbol')?.id

    // Arcs and dots go on top, so a marker is never buried under basemap paint.
    const onTop = [...arcLayers(), ...countryLayers(), ...cityLayers(), ...spotLayers()]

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
      style: STYLE_URL,
      center: [78, 22],
      zoom: 1.6,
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

    map.on('load', () => {
      map.setProjection({ type: 'globe' })
      map.setSky({
        'sky-color': '#0b1020',
        'sky-horizon-blend': 0.6,
        'horizon-color': '#334155',
        'horizon-fog-blend': 0.6,
        'fog-color': '#05070f',
        'fog-ground-blend': 0.1,
        // Atmosphere only reads as atmosphere from far out; fading it by zoom
        // keeps the street-level view clean.
        'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.6, 8, 0],
      })

      applySources(map)
      readyRef.current = true
      map.resize()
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
        layers: INTERACTIVE_LAYERS as unknown as string[],
      })
      const hit = hits[0]
      if (!hit) {
        onSelect(null)
        return
      }
      const props = hit.properties ?? {}
      const coords = (hit.geometry as GeoJSON.Point).coordinates as [number, number]
      onSelect({
        tier: props.tier,
        id: props.id,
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
    // iOS Safari discards WebGL contexts under memory pressure or when the tab
    // is backgrounded. Without this the user returns to a dead grey rectangle.
    const canvas = map.getCanvas()
    const onContextLost = (e: Event) => {
      e.preventDefault()
      console.warn('[globe] WebGL context lost')
    }
    const onContextRestored = () => {
      console.info('[globe] WebGL context restored — reattaching layers')
      readyRef.current = false
      try {
        map.resize()
        applySources(map)
        readyRef.current = true
      } catch (err) {
        console.error('[globe] failed to restore', err)
      }
    }
    canvas.addEventListener('webglcontextlost', onContextLost, false)
    canvas.addEventListener('webglcontextrestored', onContextRestored, false)

    const releaseGestures = containSafariGestures()

    // --- animation ----------------------------------------------------------
    let dashStep = -1
    const stopLoop = startRafLoop((_delta, elapsed) => {
      if (!readyRef.current) return

      // Marching dashes along the journey arcs.
      if (!reduceMotion && map.getLayer(LAYERS.arcsFlow)) {
        const step = Math.floor(elapsed / 55) % DASH_CYCLE.length
        if (step !== dashStep) {
          dashStep = step
          map.setPaintProperty(LAYERS.arcsFlow, 'line-dasharray', DASH_CYCLE[step]!)
        }
      }

      // Idle auto-rotate, only while zoomed out far enough to read as a globe.
      if (reduceMotion) return
      const idleFor = performance.now() - lastInteractionRef.current
      if (idleFor < 4000 || map.getZoom() > 3.2 || map.isMoving()) return
      // Degrees per millisecond — wall-clock paced, so 120Hz ProMotion and a
      // 60Hz screen rotate at the same real-world speed.
      map.setCenter([map.getCenter().lng + 0.0022 * _delta, map.getCenter().lat])
    })

    // iOS fires resize on URL-bar collapse and rotation; both need a re-layout.
    const onResize = () => map.resize()
    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)

    return () => {
      stopLoop()
      releaseGestures()
      clearPress()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      map.remove()
      mapRef.current = null
      readyRef.current = false
    }
    // Mount once. Data and selection are pushed in by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- data updates ---------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    applySources(map)
  }, [geo, applySources])

  // --- timeline filter ------------------------------------------------------
  // Applied as a MapLibre filter rather than by rebuilding the GeoJSON: the
  // work happens at render time, so dragging the scrubber stays smooth even
  // with thousands of features.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return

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
    for (const id of [LAYERS.arcsBase, LAYERS.arcsFlow]) {
      if (map.getLayer(id)) map.setFilter(id, arcFilter as never)
    }
  }, [timeCutoff, geo])

  // --- arc visibility -------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    const visibility = showArcs ? 'visible' : 'none'
    for (const id of [LAYERS.arcsBase, LAYERS.arcsFlow]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility)
    }
  }, [showArcs, geo])

  // --- fly to selection -----------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map || !selected) return

    // Tapping a country dot should land you among its cities, and a city among
    // its places — each tap crosses exactly one tier boundary.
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
  return (
    <div className="absolute inset-0 touch-none">
      <div ref={containerRef} className="h-full w-full" aria-label="Globe of visited places" />
    </div>
  )
}

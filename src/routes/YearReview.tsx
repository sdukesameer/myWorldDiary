import { useEffect, useMemo, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { AtlasIndex, VisitWithPlace } from '@/lib/atlas'
import { formatVisitDate, homeCity } from '@/lib/atlas'
import { useAtlas } from '@/hooks/useAtlas'
import { bowedArc, flagEmoji, formatKm, haversineKm, splitAntimeridian } from '@/lib/geo'
import { continentOf } from '@/lib/continents'
import { UnauthorizedError } from '@/lib/api'
import { LAYERS, SOURCES, arcLayers, spotLayers } from '@/lib/layers'
import type { MapTheme } from '@/lib/layers'
import { STYLE_URLS } from '@/components/MapGlobe'
import { renderPixelRatio } from '@/lib/viewport'
import {
  IconChevronLeft,
  IconChevronRight,
  IconFlag,
  IconPin,
  IconSpinner,
  IconStar,
  IconSuitcase,
} from '@/components/icons'

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/**
 * One year, as a page.
 *
 * The passport answers "all of it"; this answers "that year", which is the unit
 * people actually think and talk in. Everything on it is derived from data that
 * already existed — no new columns, no new requests — so a year that happened
 * before this view was written reads exactly as well as the current one.
 */
export default function YearReviewRoute({
  onLocked,
  theme,
}: {
  onLocked: () => void
  theme: MapTheme
}) {
  const { year: yearParam } = useParams<{ year: string }>()
  const { index, isLoading, error } = useAtlas()
  const navigate = useNavigate()

  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])

  const year = Number(yearParam)
  const review = useMemo(() => (index ? summarise(index, year) : null), [index, year])

  // Left and right walk to the adjacent years that actually have entries.
  const neighbours = useMemo(() => {
    if (!index) return { prev: null as number | null, next: null as number | null }
    const years = index.years
    const at = years.indexOf(year)
    return {
      prev: at > 0 ? (years[at - 1] ?? null) : null,
      next: at !== -1 && at < years.length - 1 ? (years[at + 1] ?? null) : null,
    }
  }, [index, year])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && neighbours.prev) navigate(`/year/${neighbours.prev}`)
      if (e.key === 'ArrowRight' && neighbours.next) navigate(`/year/${neighbours.next}`)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [neighbours, navigate])

  if (isLoading || !index) {
    return (
      <div className="grid min-h-dvh place-items-center bg-void">
        <div className="text-accent" role="status" aria-label="Loading">
          <IconSpinner size={40} />
        </div>
      </div>
    )
  }

  if (!review) {
    return (
      <div className="grid h-dvh place-items-center bg-void px-6 text-center">
        <div>
          <p className="text-lg font-medium">Nothing recorded in {yearParam}.</p>
          <Link to="/passport" className="mt-4 inline-block text-accent">
            Back to the passport
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="h-dvh overflow-y-auto overscroll-contain bg-void pt-safe pb-nav px-safe">
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-void/85 px-3 py-2.5 backdrop-blur">
        <Link
          to="/passport"
          aria-label="Back to the passport"
          className="grid h-11 w-11 place-items-center rounded-full text-ink-dim active:bg-raise"
        >
          <IconChevronLeft size={24} />
        </Link>
        <h1 className="text-lg font-semibold">{year} in review</h1>
        {/* The year is part of the control, not just its tooltip: a bare chevron
            in a corner gives no clue which way it travels through your life. */}
        <div className="ml-auto flex items-center gap-1">
          {neighbours.prev && (
            <Link
              to={`/year/${neighbours.prev}`}
              aria-label={`${neighbours.prev} in review`}
              className="flex h-11 items-center gap-0.5 rounded-full pl-1.5 pr-2.5 text-sm font-semibold text-ink-dim active:bg-raise"
            >
              <IconChevronLeft size={20} />
              {neighbours.prev}
            </Link>
          )}
          {neighbours.next && (
            <Link
              to={`/year/${neighbours.next}`}
              aria-label={`${neighbours.next} in review`}
              className="flex h-11 items-center gap-0.5 rounded-full pl-2.5 pr-1.5 text-sm font-semibold text-ink-dim active:bg-raise"
            >
              {neighbours.next}
              <IconChevronRight size={20} />
            </Link>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-2xl space-y-6 px-4">
        {/* --- the shape of the year --- */}
        <YearMap visits={review.visits} theme={theme} />

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile value={String(review.visits.length)} label={review.visits.length === 1 ? 'entry' : 'entries'} />
          <Tile value={String(review.placeCount)} label={review.placeCount === 1 ? 'place' : 'places'} />
          <Tile value={String(review.countryCodes.length)} label={review.countryCodes.length === 1 ? 'country' : 'countries'} />
          <Tile value={review.km ? formatKm(review.km) : '0 km'} label="travelled" />
        </section>

        {review.newCountries.length > 0 && (
          <section className="rounded-2xl border border-accent/20 bg-accent/5 p-4">
            <h2 className="flex items-center gap-2 text-sm font-medium text-accent">
              <IconFlag size={15} />
              First time in
            </h2>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {review.newCountries.map((c) => (
                <span
                  key={c.code}
                  className="flex items-center gap-2 rounded-full bg-void/40 px-3 py-1.5 text-sm"
                >
                  <span className="text-lg leading-none">{flagEmoji(c.code)}</span>
                  {c.name}
                </span>
              ))}
            </div>
            {review.newContinents.length > 0 && (
              <p className="mt-2.5 text-sm text-ink-dim">
                A new continent, too: {review.newContinents.join(', ')}.
              </p>
            )}
          </section>
        )}

        <section className="grid gap-3 sm:grid-cols-2">
          {review.busiestMonth && (
            <Card label="Busiest month">
              <p className="text-xl font-semibold">{MONTHS[review.busiestMonth.month]}</p>
              <p className="text-sm text-ink-faint">
                {review.busiestMonth.count} {review.busiestMonth.count === 1 ? 'entry' : 'entries'}
              </p>
            </Card>
          )}

          {review.longestHop && (
            <Card label="Longest journey">
              <p className="text-base leading-snug font-semibold">
                {review.longestHop.from} → {review.longestHop.to}
              </p>
              <p className="text-sm text-ink-faint">{formatKm(review.longestHop.km)}</p>
            </Card>
          )}

          {review.best && (
            <Card label="Your highest rated">
              <Link
                to={`/?place=${review.best.place.id}`}
                className="text-base leading-snug font-semibold underline-offset-2 hover:underline"
              >
                {review.best.place.name}
              </Link>
              <p className="mt-0.5 flex items-center gap-1 text-gold">
                {Array.from({ length: review.best.rating ?? 0 }, (_, i) => (
                  <IconStar key={i} size={14} filled />
                ))}
              </p>
              {review.best.title && (
                <p className="text-sm text-ink-faint">{review.best.title}</p>
              )}
            </Card>
          )}

          {review.farthest && (
            <Card label={`Farthest from ${review.homeName}`}>
              <Link
                to={`/?place=${review.farthest.place.id}`}
                className="text-base leading-snug font-semibold underline-offset-2 hover:underline"
              >
                {review.farthest.place.name}
              </Link>
              <p className="text-sm text-ink-faint">{formatKm(review.farthest.km)} away</p>
            </Card>
          )}
        </section>

        {review.trips.length > 0 && (
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-medium text-ink-dim">
              <IconSuitcase size={15} />
              Trips that year
            </h2>
            <div className="flex flex-wrap gap-2">
              {review.trips.map((t) => (
                <span key={t} className="rounded-full bg-slate-veil/60 px-3 py-1.5 text-sm wrap-anywhere">
                  {t}
                </span>
              ))}
            </div>
          </section>
        )}

        {review.topTags.length > 0 && (
          <section>
            <h2 className="mb-2 text-sm font-medium text-ink-dim">
              What the year was about
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {review.topTags.map(({ tag, count }) => (
                <span
                  key={tag}
                  className="rounded-full bg-accent/10 px-2.5 py-1 text-sm wrap-anywhere text-accent"
                >
                  {tag} <span className="opacity-60">{count}</span>
                </span>
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="mb-2 text-sm font-medium text-ink-dim">
            Everywhere, in order
          </h2>
          <ol className="space-y-1">
            {review.visits.map((visit) => (
              <li key={visit.id}>
                <Link
                  to={`/?place=${visit.place.id}`}
                  className="flex items-baseline gap-3 rounded-lg px-3 py-2 active:bg-raise"
                >
                  <span className="w-24 shrink-0 text-xs text-ink-faint">
                    {formatVisitDate(visit.visitedOn, visit.precision)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {visit.place.name}
                    {visit.title && <span className="text-ink-faint"> — {visit.title}</span>}
                  </span>
                  <span className="shrink-0 text-sm">{flagEmoji(visit.place.countryCode)}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}

/**
 * The year's journeys, on a real map.
 *
 * This was an inline SVG with a graticule and no basemap, which was accurate and
 * unreadable: a line between two points means very little without the coastline
 * that makes them places.
 *
 * So the map draws it. A second MapLibre instance is a real cost — another WebGL
 * context — but this is a page you navigate to deliberately rather than the shell
 * that must boot instantly, and letting the map project the arcs is the only way
 * they are guaranteed to sit exactly where the basemap says they should. Drawing
 * them myself in SVG would mean re-implementing Web Mercator and being subtly
 * wrong about latitude.
 *
 * Every interaction is off: no scroll, no drag, no pinch, no keyboard. It is a
 * picture of a year, not an instrument — which is what was asked for, and it also
 * means it can never end up showing a different place than its caption claims.
 */
function YearMap({ visits, theme }: { visits: VisitWithPlace[]; theme: MapTheme }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)

  const geo = useMemo(() => yearGeo(visits), [visits])

  useEffect(() => {
    if (!containerRef.current || mapRef.current || !geo) return

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URLS[theme],
      bounds: geo.bounds,
      // Asymmetric on purpose: every marker carries a name and a date *below* it,
      // so the bottom needs more room than the top or the last stop's date is
      // sliced off by the frame.
      fitBoundsOptions: { padding: { top: 44, right: 64, bottom: 64, left: 64 }, animate: false },
      // Mercator, not globe: this is a flat panel in a document, and a sphere in a
      // 640x300 box shows less of the journey than the projection it was drawn for.
      attributionControl: { compact: true },
      interactive: false,
      pixelRatio: renderPixelRatio(),
    })
    mapRef.current = map

    const dress = () => {
      if (map.getSource(SOURCES.arcs)) return
      map.addSource(SOURCES.arcs, { type: 'geojson', data: geo.arcs })
      map.addSource(SOURCES.spots, { type: 'geojson', data: geo.spots })
      for (const spec of [...arcLayers(theme), ...spotLayers(theme)]) {
        if (!map.getLayer(spec.id)) map.addLayer(spec as maplibregl.LayerSpecification)
      }
      // The spot tier normally fades in only past zoom 10; here every pin must be
      // visible at whatever zoom the bounds happened to produce.
      for (const id of [LAYERS.spotDot, LAYERS.spotGlow, LAYERS.spotLabel]) {
        if (!map.getLayer(id)) continue
        map.setPaintProperty(id, id === LAYERS.spotLabel ? 'text-opacity' : 'circle-opacity', 1)
        if (id === LAYERS.spotDot) map.setPaintProperty(id, 'circle-stroke-opacity', 1)
      }
    }

    map.on('load', dress)
    // Same safety net as the globe: `load` does not always arrive.
    map.on('styledata', () => {
      if (!map.getLayer(LAYERS.arcsLine)) dress()
    })

    return () => {
      map.remove()
      mapRef.current = null
    }
    // Rebuilt from scratch when the year or theme changes — it is a static picture,
    // so there is nothing to preserve across one.
  }, [geo, theme])

  if (!geo) return null

  return (
    <figure className="overflow-hidden rounded-2xl bg-slate-veil/50">
      <div
        ref={containerRef}
        className="h-64 w-full sm:h-80"
        role="region"
        aria-label={`The year's journeys between ${visits.length} stops`}
      />
      <figcaption className="flex items-center gap-1.5 px-4 py-2 text-[11px] text-ink-faint">
        <IconPin size={13} />
        {visits.length === 1 ? '1 stop' : `${visits.length} stops, in the order you made them`}
      </figcaption>
    </figure>
  )
}

/**
 * The arcs and pins for one year, plus the box that contains them.
 *
 * The bounds include the *curves*, not just the endpoints: a bowed arc reaches well
 * outside the box drawn round the two places it joins, and fitting to the endpoints
 * alone clips the middle of every long flight.
 */
function yearGeo(visits: VisitWithPlace[]) {
  if (!visits.length) return null

  const arcs: GeoJSON.Feature[] = []
  const all: [number, number][] = []

  for (const v of visits) all.push([v.place.lng, v.place.lat])

  for (let i = 1; i < visits.length; i++) {
    const a = visits[i - 1]!.place
    const b = visits[i]!.place
    if (a.id === b.id) continue
    if (haversineKm({ lng: a.lng, lat: a.lat }, { lng: b.lng, lat: b.lat }) < 0.02) continue
    for (const line of splitAntimeridian(
      bowedArc({ lng: a.lng, lat: a.lat }, { lng: b.lng, lat: b.lat }, 64),
    )) {
      arcs.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line },
        properties: {},
      })
      all.push(...line)
    }
  }

  let minLng = Infinity
  let maxLng = -Infinity
  let minLat = Infinity
  let maxLat = -Infinity
  for (const [lng, lat] of all) {
    minLng = Math.min(minLng, lng)
    maxLng = Math.max(maxLng, lng)
    minLat = Math.min(minLat, lat)
    maxLat = Math.max(maxLat, lat)
  }

  // A year spent in one city collapses to a point; give it some ground around it.
  if (maxLng - minLng < 0.05) {
    minLng -= 0.05
    maxLng += 0.05
  }
  if (maxLat - minLat < 0.05) {
    minLat -= 0.05
    maxLat += 0.05
  }

  return {
    arcs: { type: 'FeatureCollection', features: arcs } as GeoJSON.FeatureCollection,
    spots: {
      type: 'FeatureCollection',
      features: visits.map((v) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [v.place.lng, v.place.lat] },
        properties: { name: v.place.name, sublabel: formatVisitDate(v.visitedOn, v.precision) },
      })),
    } as GeoJSON.FeatureCollection,
    bounds: [minLng, minLat, maxLng, maxLat] as [number, number, number, number],
  }
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-2xl bg-slate-veil/60 px-2 py-4 text-center">
      <p className="text-lg font-semibold whitespace-nowrap tabular-nums min-[360px]:text-2xl">{value}</p>
      <p className="text-xs text-ink-faint">{label}</p>
    </div>
  )
}

function Card({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-slate-veil/60 p-4 wrap-anywhere">
      <p className="mb-1 text-[11px] text-ink-faint">{label}</p>
      {children}
    </div>
  )
}

/**
 * Everything the page shows, computed once.
 *
 * "First time in" is the interesting one: it compares against every visit *before*
 * this year, so a country counts as new only if the year is genuinely when you
 * first went — which is what makes the section worth reading rather than a
 * restatement of the country list above it.
 */
function summarise(index: AtlasIndex, year: number) {
  if (!Number.isInteger(year)) return null

  const prefix = String(year)
  const visits = index.chronological.filter((v) => v.visitedOn.startsWith(prefix))
  // null rather than a partial object: a half-populated summary would make every
  // field below optional and push the guard into a dozen render sites.
  if (!visits.length) return null

  const before = index.chronological.filter((v) => v.visitedOn < prefix)
  const seenCountries = new Set(
    before.map((v) => v.place.countryCode).filter((c): c is string => Boolean(c)),
  )
  const seenContinents = new Set(
    [...seenCountries].map(continentOf).filter((c): c is NonNullable<typeof c> => Boolean(c)),
  )

  const countryNames = new Map<string, string>()
  for (const v of visits) {
    if (v.place.countryCode) {
      countryNames.set(v.place.countryCode, v.place.countryName ?? v.place.countryCode)
    }
  }
  const countryCodes = [...countryNames.keys()]
  const newCountries = countryCodes
    .filter((c) => !seenCountries.has(c))
    .map((code) => ({ code, name: countryNames.get(code)! }))
  const newContinents = [
    ...new Set(
      newCountries
        .map((c) => continentOf(c.code))
        .filter((c): c is NonNullable<typeof c> => Boolean(c) && !seenContinents.has(c!)),
    ),
  ]

  let km = 0
  let longestHop: { km: number; from: string; to: string } | null = null
  for (let i = 1; i < visits.length; i++) {
    const a = visits[i - 1]!.place
    const b = visits[i]!.place
    if (a.id === b.id) continue
    const hop = haversineKm({ lng: a.lng, lat: a.lat }, { lng: b.lng, lat: b.lat })
    km += hop
    if (!longestHop || hop > longestHop.km) longestHop = { km: hop, from: a.name, to: b.name }
  }

  const perMonth = new Array(12).fill(0) as number[]
  for (const v of visits) perMonth[Number(v.visitedOn.slice(5, 7)) - 1]! += 1
  const busiestCount = Math.max(...perMonth)
  // A year of year-precision entries has every month reading as January, which
  // would be a lie dressed up as a statistic.
  const monthsAreReal = visits.some((v) => v.precision !== 'year')
  const busiestMonth =
    monthsAreReal && busiestCount > 0
      ? { month: perMonth.indexOf(busiestCount), count: busiestCount }
      : null

  const best = [...visits]
    .filter((v) => v.rating)
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))[0]

  const home = homeCity(index)
  const farthest = home
    ? [...visits]
        .map((v) => ({
          place: v.place,
          km: haversineKm({ lng: home.lng, lat: home.lat }, { lng: v.place.lng, lat: v.place.lat }),
        }))
        .sort((a, b) => b.km - a.km)[0]
    : null

  const tagCounts = new Map<string, number>()
  for (const v of visits) for (const t of v.tags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1)

  return {
    visits,
    placeCount: new Set(visits.map((v) => v.place.id)).size,
    countryCodes,
    newCountries,
    newContinents,
    km,
    longestHop,
    busiestMonth,
    best,
    farthest: farthest && farthest.km > 1 ? farthest : null,
    homeName: home?.name ?? 'home',
    trips: [
      ...new Set(
        visits
          .map((v) => (v.tripId ? index.tripsById.get(v.tripId)?.title : null))
          .filter((t): t is string => Boolean(t)),
      ),
    ],
    topTags: [...tagCounts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
      .slice(0, 8),
  }
}

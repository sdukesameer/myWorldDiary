import { useEffect, useMemo } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { AtlasIndex, VisitWithPlace } from '@/lib/atlas'
import { formatVisitDate, homeCity } from '@/lib/atlas'
import { useAtlas } from '@/hooks/useAtlas'
import { bowedArc, flagEmoji, formatKm, haversineKm, splitAntimeridian } from '@/lib/geo'
import { continentOf } from '@/lib/continents'
import { UnauthorizedError } from '@/lib/api'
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
export default function YearReviewRoute({ onLocked }: { onLocked: () => void }) {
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
    <div className="h-dvh overflow-y-auto overscroll-contain bg-void pb-16 pt-safe px-safe">
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-void/85 px-3 py-2.5 backdrop-blur">
        <Link
          to="/passport"
          aria-label="Back to the passport"
          className="grid h-11 w-11 place-items-center rounded-full text-ink-dim active:bg-raise"
        >
          <IconChevronLeft size={24} />
        </Link>
        <h1 className="text-lg font-semibold">{year} in review</h1>
        <div className="ml-auto flex gap-1">
          {neighbours.prev && (
            <Link
              to={`/year/${neighbours.prev}`}
              aria-label={`${neighbours.prev} in review`}
              title={String(neighbours.prev)}
              className="grid h-11 w-11 place-items-center rounded-full text-ink-dim active:bg-raise"
            >
              <IconChevronLeft size={22} />
            </Link>
          )}
          {neighbours.next && (
            <Link
              to={`/year/${neighbours.next}`}
              aria-label={`${neighbours.next} in review`}
              title={String(neighbours.next)}
              className="grid h-11 w-11 place-items-center rounded-full text-ink-dim active:bg-raise"
            >
              <IconChevronRight size={22} />
            </Link>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-2xl space-y-6 px-4">
        {/* --- the shape of the year --- */}
        <YearMap visits={review.visits} />

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile value={String(review.visits.length)} label={review.visits.length === 1 ? 'entry' : 'entries'} />
          <Tile value={String(review.placeCount)} label="places" />
          <Tile value={String(review.countryCodes.length)} label="countries" />
          <Tile value={formatKm(review.km)} label="travelled" />
        </section>

        {review.newCountries.length > 0 && (
          <section className="rounded-2xl border border-accent/20 bg-accent/5 p-4">
            <h2 className="flex items-center gap-2 text-xs tracking-wide text-accent uppercase">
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
              <p className="mt-2.5 text-[13px] text-ink-dim">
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
              <p className="text-[15px] leading-snug font-semibold">
                {review.longestHop.from} → {review.longestHop.to}
              </p>
              <p className="text-sm text-ink-faint">{formatKm(review.longestHop.km)}</p>
            </Card>
          )}

          {review.best && (
            <Card label="Your highest rated">
              <Link
                to={`/?place=${review.best.place.id}`}
                className="text-[15px] leading-snug font-semibold underline-offset-2 hover:underline"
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
                className="text-[15px] leading-snug font-semibold underline-offset-2 hover:underline"
              >
                {review.farthest.place.name}
              </Link>
              <p className="text-sm text-ink-faint">{formatKm(review.farthest.km)} away</p>
            </Card>
          )}
        </section>

        {review.trips.length > 0 && (
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-xs tracking-wide text-ink-faint uppercase">
              <IconSuitcase size={15} />
              Trips that year
            </h2>
            <div className="flex flex-wrap gap-2">
              {review.trips.map((t) => (
                <span key={t} className="rounded-full bg-slate-veil/60 px-3 py-1.5 text-sm">
                  {t}
                </span>
              ))}
            </div>
          </section>
        )}

        {review.topTags.length > 0 && (
          <section>
            <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">
              What the year was about
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {review.topTags.map(({ tag, count }) => (
                <span
                  key={tag}
                  className="rounded-full bg-accent/10 px-2.5 py-1 text-[13px] text-accent"
                >
                  {tag} <span className="opacity-60">{count}</span>
                </span>
              ))}
            </div>
          </section>
        )}

        <section>
          <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">
            Everywhere, in order
          </h2>
          <ol className="space-y-1">
            {review.visits.map((visit) => (
              <li key={visit.id}>
                <Link
                  to={`/?place=${visit.place.id}`}
                  className="flex items-baseline gap-3 rounded-lg px-3 py-2 active:bg-raise"
                >
                  <span className="w-24 shrink-0 text-[12px] text-ink-faint">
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
 * The year's journeys as inline SVG.
 *
 * Deliberately not a second MapLibre instance. A whole WebGL context and a tile
 * budget for a decorative panel is an unreasonable price on a phone, and this
 * needs to survive being screenshotted and printed — which a canvas does badly.
 *
 * There is no basemap because there is no country geometry in the bundle to draw
 * one from. Instead the frame is cropped to the year's own bounding box and given
 * a graticule, so the arcs have a sense of scale and position without pretending
 * to be a map. It reads as a diagram of a year's travel, which is what it is.
 */
function YearMap({ visits }: { visits: VisitWithPlace[] }) {
  const W = 640
  const H = 300

  const geometry = useMemo(() => {
    const points = visits.map((v) => ({ lng: v.place.lng, lat: v.place.lat }))
    if (!points.length) return null

    // Every arc first, so the frame can include the curves and not just the ends —
    // a bowed arc reaches well outside the box drawn round its endpoints.
    const paths: [number, number][][] = []
    for (let i = 1; i < visits.length; i++) {
      const a = visits[i - 1]!.place
      const b = visits[i]!.place
      if (a.id === b.id) continue
      if (haversineKm({ lng: a.lng, lat: a.lat }, { lng: b.lng, lat: b.lat }) < 1) continue
      for (const line of splitAntimeridian(
        bowedArc({ lng: a.lng, lat: a.lat }, { lng: b.lng, lat: b.lat }, 48),
      )) {
        paths.push(line)
      }
    }

    const all = [...points.map((p): [number, number] => [p.lng, p.lat]), ...paths.flat()]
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

    // A year spent in one city collapses to a point; pad it out to something
    // with area so the projection does not divide by zero.
    const padLng = Math.max((maxLng - minLng) * 0.18, 3)
    const padLat = Math.max((maxLat - minLat) * 0.18, 3)
    minLng -= padLng
    maxLng += padLng
    minLat -= padLat
    maxLat += padLat

    // Equirectangular, with one scale for both axes so shapes are not stretched.
    const scale = Math.min(W / (maxLng - minLng), H / (maxLat - minLat))
    const offsetX = (W - (maxLng - minLng) * scale) / 2
    const offsetY = (H - (maxLat - minLat) * scale) / 2
    const project = ([lng, lat]: [number, number]): [number, number] => [
      offsetX + (lng - minLng) * scale,
      offsetY + (maxLat - lat) * scale,
    ]

    // Graticule every 10° where the frame is small, every 30° where it is large.
    const step = maxLng - minLng > 90 ? 30 : 10
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = []
    for (let lng = Math.ceil(minLng / step) * step; lng <= maxLng; lng += step) {
      const [x] = project([lng, maxLat])
      lines.push({ x1: x, y1: 0, x2: x, y2: H })
    }
    for (let lat = Math.ceil(minLat / step) * step; lat <= maxLat; lat += step) {
      const [, y] = project([minLng, lat])
      lines.push({ x1: 0, y1: y, x2: W, y2: y })
    }

    return {
      lines,
      arcs: paths.map((line) => line.map(project).map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')),
      dots: visits.map((v) => {
        const [x, y] = project([v.place.lng, v.place.lat])
        return { x, y, name: v.place.name, id: v.id }
      }),
    }
  }, [visits])

  if (!geometry) return null

  return (
    <figure className="overflow-hidden rounded-2xl bg-slate-veil/50">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full"
        role="img"
        aria-label={`The year's journeys between ${geometry.dots.length} places`}
      >
        <g stroke="currentColor" strokeWidth="0.5" className="text-ink-faint/25">
          {geometry.lines.map((l, i) => (
            <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
          ))}
        </g>

        {/* The casing under the line does the same job as on the globe: it keeps
            the route legible wherever it crosses. */}
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {geometry.arcs.map((points, i) => (
            <polyline key={`c${i}`} points={points} stroke="var(--color-deep)" strokeWidth="4" />
          ))}
          {geometry.arcs.map((points, i) => (
            <polyline key={`a${i}`} points={points} stroke="var(--color-accent)" strokeWidth="2" />
          ))}
        </g>

        <g>
          {geometry.dots.map((d) => (
            <circle
              key={d.id}
              cx={d.x}
              cy={d.y}
              r="4.5"
              fill="var(--color-gold)"
              stroke="var(--color-deep)"
              strokeWidth="1.5"
            />
          ))}
        </g>
      </svg>
      <figcaption className="flex items-center gap-1.5 px-4 py-2 text-[11px] text-ink-faint">
        <IconPin size={13} />
        {geometry.dots.length} stops, in the order you made them
      </figcaption>
    </figure>
  )
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-2xl bg-slate-veil/60 p-4 text-center">
      <p className="text-2xl font-semibold">{value}</p>
      <p className="text-xs text-ink-faint">{label}</p>
    </div>
  )
}

function Card({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-slate-veil/60 p-4">
      <p className="mb-1 text-[11px] tracking-wide text-ink-faint uppercase">{label}</p>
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

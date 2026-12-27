import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { AtlasIndex } from '@/lib/atlas'
import { formatVisitDate } from '@/lib/atlas'
import { codesIn, countryName } from '@/lib/continents'
import type { Continent } from '@/lib/continents'
import { visitedCities } from '@/lib/cityGroups'
import { flagEmoji, haversineKm } from '@/lib/geo'
import { IconGlobe, IconPin, IconSuitcase, IconTag, IconX } from '@/components/icons'

/** What the sheet is describing. */
export type CoverageTarget =
  | { kind: 'country'; code: string }
  | { kind: 'continent'; name: Continent }
  | { kind: 'trip'; id: string }
  | { kind: 'tag'; tag: string }

interface CoverageDetailProps {
  index: AtlasIndex
  target: CoverageTarget
  onClose: () => void
  /** Opens another country from inside the continent list. */
  onPickCountry: (code: string) => void
}

interface CityTile {
  key: string
  name: string
  placeCount: number
  visitCount: number
  photoUrl: string | null
  /** The place the tile links to — the first one you recorded there. */
  placeId: string
  firstOn: string
}

/**
 * A country or a continent, opened by tapping its flag, its coverage row or its
 * continent chip.
 *
 * The passport's lists answer "how much", and this answers "which" — the question
 * you actually have when you look at a row that says fourteen cities and cannot
 * remember the fourteenth. Cities are tiles rather than list rows because the
 * diary already has a photo for most places, and a photo is a better index into a
 * memory than its name is.
 */
export default function CoverageDetail({
  index,
  target,
  onClose,
  onPickCountry,
}: CoverageDetailProps) {
  const data = useMemo(() => {
    if (target.kind === 'country') return countryData(index, target.code)
    if (target.kind === 'trip') return tripData(index, target.id)
    if (target.kind === 'tag') return tagData(index, target.tag)
    return continentData(index, target.name)
  }, [index, target])

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-void/80 backdrop-blur-sm md:items-center">
      <div className="surface flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl md:max-w-2xl md:rounded-2xl">
        <header className="flex shrink-0 items-center gap-3 border-b border-line-soft px-4 py-3">
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-dim active:bg-raise"
          >
            <IconX size={22} />
          </button>
          <span className="shrink-0 text-2xl leading-none text-ink-dim">{data.emblem}</span>
          <h2 className="min-w-0 flex-1 truncate font-semibold">{data.title}</h2>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-safe">
          {/* --- the headline meter --- */}
          <section className="rounded-2xl border border-line-soft bg-slate-veil/60 p-4">
            <p className="text-xs text-ink-dim">{data.meterLabel}</p>
            <p className="mt-1 flex items-baseline gap-2">
              <span className="text-4xl leading-none font-semibold text-accent">
                {data.meterValue}
              </span>
              <span className="text-sm text-ink-dim">{data.meterOf}</span>
            </p>
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-raise-strong"
              role="progressbar"
              aria-valuenow={Math.round(data.percent)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={data.meterLabel}
            >
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: `${Math.max(data.percent, 1.5)}%` }}
              />
            </div>
            <p className="mt-1.5 text-xs text-ink-faint">{data.meterNote}</p>
          </section>

          {/* --- the counts --- */}
          <div className="mt-4 grid grid-cols-3 gap-2">
            {data.tiles.map((tile) => (
              <div key={tile.label} className="rounded-xl bg-slate-veil/60 p-3 text-center">
                <p className="text-xl leading-none font-semibold">{tile.value}</p>
                <p className="mt-1 text-[11px] text-ink-faint">{tile.label}</p>
              </div>
            ))}
          </div>

          {/* --- cities, as tiles --- */}
          {data.cities.length > 0 && (
            <section className="mt-6">
              <h3 className="mb-2 text-sm font-medium text-ink-dim">
                {data.tileHeading}
              </h3>
              <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {data.cities.map((city) => (
                  <li key={city.key}>
                    <Link
                      to={`/?place=${encodeURIComponent(city.placeId)}`}
                      className="group block overflow-hidden rounded-xl bg-slate-veil/60 active:scale-[0.98]"
                    >
                      {/* A fixed aspect box either way, so a city with a photo and
                          one without still line up on the same grid row. */}
                      <div className="relative aspect-[4/3] w-full overflow-hidden bg-raise-strong">
                        {city.photoUrl ? (
                          <img
                            src={city.photoUrl}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="grid h-full w-full place-items-center text-ink-faint">
                            <IconPin size={26} />
                          </div>
                        )}
                      </div>
                      <div className="p-2.5">
                        <p className="truncate text-sm font-medium">{city.name}</p>
                        {/* The place count is only worth printing when the tile
                            stands for more than one place. On a trip's stops and a
                            tag's places it is always 1, and "1 place · 1 visit"
                            spends a line saying nothing. */}
                        <p className="mt-0.5 text-[11px] text-ink-faint">
                          {city.placeCount > 1 && `${city.placeCount} places · `}
                          {city.visitCount} {city.visitCount === 1 ? 'visit' : 'visits'}
                        </p>
                        <p className="text-[11px] text-ink-faint">
                          {data.tileDateLabel === 'exact'
                            ? formatVisitDate(city.firstOn, 'day')
                            : `since ${city.firstOn.slice(0, 4)}`}
                        </p>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* --- the rest of the continent --- */}
          {data.countries.length > 0 && (
            <section className="mt-6">
              <h3 className="mb-2 text-sm font-medium text-ink-dim">
                Every country here
              </h3>
              <ul className="space-y-1.5">
                {data.countries.map((c) => (
                  <li key={c.code}>
                    {c.visits > 0 ? (
                      <button
                        onClick={() => onPickCountry(c.code)}
                        className="flex w-full items-center gap-3 rounded-xl bg-slate-veil/60 p-2.5 text-left active:bg-slate-veil"
                      >
                        <span className="shrink-0 text-xl leading-none">{flagEmoji(c.code)}</span>
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.name}</span>
                        <span className="shrink-0 text-[11px] text-accent">
                          {c.visits} {c.visits === 1 ? 'visit' : 'visits'}
                        </span>
                      </button>
                    ) : (
                      /* Not a button: there is nothing to open, and a control that
                         does nothing is worse than plain text. */
                      <div className="flex items-center gap-3 rounded-xl p-2.5 opacity-45">
                        <span className="shrink-0 text-xl leading-none grayscale">
                          {flagEmoji(c.code)}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm">{c.name}</span>
                        <span className="shrink-0 text-[11px] text-ink-faint">not yet</span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

interface CountRow {
  code: string
  name: string
  visits: number
}

interface Shaped {
  title: string
  emblem: ReactNode
  /** Labels the tile grid — "35 cities" reads wrong for a trip or a tag. */
  tileHeading: string
  /** 'exact' prints each tile's own date; 'since' prints just its year. */
  tileDateLabel?: 'exact' | 'since'
  meterLabel: string
  meterValue: string
  meterOf: string
  meterNote: string
  percent: number
  tiles: { label: string; value: string }[]
  cities: CityTile[]
  countries: CountRow[]
}

/**
 * One country: which cities, and how much of your diary it accounts for.
 *
 * The percentage is deliberately "of your diary" rather than "of the country's
 * area". There is no offline dataset here for a country's geography, and inventing
 * a denominator would produce a number that looks authoritative and means nothing.
 * Share-of-diary is a true statement about the data we have, and it moves in the
 * direction you would expect as you travel.
 *
 * The span is the honest geographic measure: the diagonal of the box your visits
 * occupy, which is what "how much of it have I seen" feels like on the ground.
 */
function countryData(index: AtlasIndex, code: string): Shaped {
  const places = index.payload.places.filter((p) => p.countryCode === code)
  const name = places[0]?.countryName ?? countryName(code)

  let visitCount = 0
  const cityOf = visitedCities(index)
  const byCity = new Map<string, CityTile>()
  let first = ''
  const lats: number[] = []
  const lngs: number[] = []

  for (const place of places) {
    const visits = index.visitsByPlace.get(place.id) ?? []
    if (!visits.length) continue
    visitCount += visits.length
    lats.push(place.lat)
    lngs.push(place.lng)

    const earliest = visits.reduce(
      (acc, v) => (acc && acc <= v.visitedOn ? acc : v.visitedOn),
      '' as string,
    )
    if (!first || (earliest && earliest < first)) first = earliest

    // Places with no city of their own are their own entry rather than being
    // dropped: a national park is somewhere you went, and it belongs in the grid.
    const city = cityOf.get(place.id)
    const key = city?.key ?? `place:${place.id}`
    const existing = byCity.get(key)
    if (existing) {
      existing.placeCount += 1
      existing.visitCount += visits.length
      existing.photoUrl = existing.photoUrl ?? place.photoUrl ?? null
      if (earliest && earliest < existing.firstOn) {
        existing.firstOn = earliest
        existing.placeId = place.id
      }
    } else {
      byCity.set(key, {
        key,
        name: city?.name ?? place.name,
        placeCount: 1,
        visitCount: visits.length,
        photoUrl: place.photoUrl ?? null,
        placeId: place.id,
        firstOn: earliest,
      })
    }
  }

  const totalPlaces = index.payload.places.filter(
    (p) => (index.visitsByPlace.get(p.id) ?? []).length > 0,
  ).length
  const withVisits = [...byCity.values()].reduce((n, c) => n + c.placeCount, 0)
  const percent = totalPlaces ? (withVisits / totalPlaces) * 100 : 0

  const span =
    lats.length > 1
      ? haversineKm(
          { lat: Math.min(...lats), lng: Math.min(...lngs) },
          { lat: Math.max(...lats), lng: Math.max(...lngs) },
        )
      : 0

  const tileCount = byCity.size
  return {
    title: name,
    emblem: flagEmoji(code),
    tileHeading: `${tileCount} ${tileCount === 1 ? 'city' : 'cities'}, most visited first`,
    meterLabel: 'Share of your diary',
    meterValue: `${percent.toFixed(percent < 10 ? 1 : 0)}%`,
    meterOf: `${withVisits} of ${totalPlaces} places`,
    meterNote:
      span > 0
        ? `Your visits here span about ${Math.round(span).toLocaleString()} km corner to corner.`
        : 'One place so far.',
    percent,
    tiles: [
      { label: byCity.size === 1 ? 'city' : 'cities', value: String(byCity.size) },
      { label: 'visits', value: String(visitCount) },
      { label: 'since', value: first ? first.slice(0, 4) : '—' },
    ],
    cities: [...byCity.values()].sort(
      (a, b) => b.visitCount - a.visitCount || a.name.localeCompare(b.name),
    ),
    countries: [],
  }
}

/**
 * One trip: every place on it, in the order you went.
 *
 * Chronological rather than most-visited-first, which is the right order for a
 * country but the wrong one for a journey — a trip *is* a sequence, and shuffling it
 * by visit count would destroy the one piece of structure it has. Repeated stops on
 * the same trip (an airport you passed through twice) collapse into one tile
 * carrying the count.
 */
function tripData(index: AtlasIndex, tripId: string): Shaped {
  const trip = index.tripsById.get(tripId)
  const visits = index.visitsByTrip.get(tripId) ?? []

  const byPlace = new Map<string, CityTile>()
  const countries = new Set<string>()
  for (const visit of visits) {
    const place = visit.place
    if (place.countryCode) countries.add(place.countryCode)
    const existing = byPlace.get(place.id)
    if (existing) {
      existing.visitCount += 1
    } else {
      byPlace.set(place.id, {
        key: place.id,
        name: place.name,
        placeCount: 1,
        visitCount: 1,
        photoUrl: place.photoUrl ?? null,
        placeId: place.id,
        firstOn: visit.visitedOn,
      })
    }
  }

  const stops = [...byPlace.values()]
  const first = visits[0]?.visitedOn ?? ''
  const last = visits[visits.length - 1]?.visitedOn ?? ''

  // Days away, inclusive of both ends, from the entries rather than the trip's own
  // start/end — those are optional and often left as whatever seeded them.
  const days =
    first && last
      ? Math.round(
          (Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000,
        ) + 1
      : 0

  const totalVisits = index.chronological.length
  const percent = totalVisits ? (visits.length / totalVisits) * 100 : 0

  return {
    title: trip?.title ?? 'That trip',
    emblem: <IconSuitcase size={22} />,
    tileHeading: `${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}, in the order you made them`,
    tileDateLabel: 'exact',
    meterLabel: 'Share of your diary',
    meterValue: `${percent.toFixed(percent < 10 ? 1 : 0)}%`,
    meterOf: `${visits.length} of ${totalVisits} entries`,
    meterNote:
      first === last
        ? `A single day, ${formatVisitDate(first, 'day')}.`
        : `${formatVisitDate(first, 'day')} – ${formatVisitDate(last, 'day')}.`,
    percent,
    tiles: [
      { label: days === 1 ? 'day away' : 'days away', value: String(days) },
      { label: stops.length === 1 ? 'stop' : 'stops', value: String(stops.length) },
      {
        label: countries.size === 1 ? 'country' : 'countries',
        value: [...countries].map((c) => flagEmoji(c)).join(' ') || '—',
      },
    ],
    cities: stops,
    countries: [],
  }
}

/**
 * One tag: every place you gave it to.
 *
 * The percentage is of *entries*, not places: a tag is something you put on a
 * visit, so "12% of your diary is tagged beach" is the honest reading of it.
 */
function tagData(index: AtlasIndex, tag: string): Shaped {
  const byPlace = new Map<string, CityTile>()
  const countries = new Set<string>()
  let tagged = 0

  for (const visit of index.chronological) {
    if (!visit.tags.includes(tag)) continue
    tagged += 1
    const place = visit.place
    if (place.countryCode) countries.add(place.countryCode)
    const existing = byPlace.get(place.id)
    if (existing) {
      existing.visitCount += 1
      if (visit.visitedOn < existing.firstOn) existing.firstOn = visit.visitedOn
    } else {
      byPlace.set(place.id, {
        key: place.id,
        name: place.name,
        placeCount: 1,
        visitCount: 1,
        photoUrl: place.photoUrl ?? null,
        placeId: place.id,
        firstOn: visit.visitedOn,
      })
    }
  }

  const places = [...byPlace.values()].sort(
    (a, b) => b.visitCount - a.visitCount || a.name.localeCompare(b.name),
  )
  const totalVisits = index.chronological.length
  const percent = totalVisits ? (tagged / totalVisits) * 100 : 0

  return {
    title: `#${tag}`,
    emblem: <IconTag size={22} />,
    tileHeading: `${places.length} ${places.length === 1 ? 'place' : 'places'} tagged #${tag}`,
    meterLabel: 'Share of your diary',
    meterValue: `${percent.toFixed(percent < 10 ? 1 : 0)}%`,
    meterOf: `${tagged} of ${totalVisits} entries`,
    meterNote:
      countries.size > 1
        ? `Across ${countries.size} countries.`
        : `Filter the globe to just these from the tag button.`,
    percent,
    tiles: [
      { label: places.length === 1 ? 'place' : 'places', value: String(places.length) },
      { label: 'entries', value: String(tagged) },
      {
        label: countries.size === 1 ? 'country' : 'countries',
        value: [...countries].map((c) => flagEmoji(c)).join(' ') || '—',
      },
    ],
    cities: places,
    countries: [],
  }
}

/**
 * One continent: how many of its countries you have been to, and which.
 *
 * This one *can* give a true percentage, because the full country list per
 * continent already ships with the app — so "9 of 51" is a fact rather than a
 * proxy. Names for the countries you have not visited come from `Intl`, which
 * every browser carries, so no name table is needed either.
 */
function continentData(index: AtlasIndex, continent: Continent): Shaped {
  const visitsByCode = new Map<string, number>()
  const nameByCode = new Map<string, string>()

  for (const place of index.payload.places) {
    const code = place.countryCode
    if (!code) continue
    const visits = (index.visitsByPlace.get(place.id) ?? []).length
    if (!visits) continue
    visitsByCode.set(code, (visitsByCode.get(code) ?? 0) + visits)
    if (place.countryName) nameByCode.set(code, place.countryName)
  }

  const all = codesIn(continent)
  const countries: CountRow[] = all
    .map((code) => ({
      code,
      name: nameByCode.get(code) ?? countryName(code),
      visits: visitsByCode.get(code) ?? 0,
    }))
    // Visited first, then alphabetically — the list is long, and the part you
    // care about should not be buried in the middle of it.
    .sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name))

  const visited = countries.filter((c) => c.visits > 0)
  const percent = all.length ? (visited.length / all.length) * 100 : 0
  const totalVisits = visited.reduce((n, c) => n + c.visits, 0)

  return {
    title: continent,
    emblem: <IconGlobe size={22} />,
    tileHeading: '',
    meterLabel: 'Countries visited here',
    meterValue: String(visited.length),
    meterOf: `of ${all.length}`,
    meterNote: `${percent.toFixed(percent < 10 ? 1 : 0)}% of ${continent}. ${totalVisits} ${
      totalVisits === 1 ? 'entry' : 'entries'
    } in total.`,
    percent,
    tiles: [
      { label: 'visited', value: String(visited.length) },
      { label: 'to go', value: String(all.length - visited.length) },
      { label: 'entries', value: String(totalVisits) },
    ],
    cities: [],
    countries,
  }
}

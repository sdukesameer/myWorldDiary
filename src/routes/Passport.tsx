import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import PassportPages from '@/components/PassportPages'
import Settings from '@/components/Settings'
import BulkImport from '@/components/BulkImport'
import CoverageDetail from '@/components/CoverageDetail'
import type { CoverageTarget } from '@/components/CoverageDetail'
import type { AtlasPlace } from '@shared/types'
import { useAtlas, ATLAS_KEY } from '@/hooks/useAtlas'
import { formatVisitDate } from '@/lib/atlas'
import { continentOf, CONTINENTS } from '@/lib/continents'
import type { Continent } from '@/lib/continents'
import { flagEmoji, formatKm, haversineKm } from '@/lib/geo'
import { UnauthorizedError } from '@/lib/api'
import ThemeToggle from '@/components/ThemeToggle'
import type { ThemeChoice } from '@/lib/theme'
import { tripStats } from '@/lib/trips'
import LoginDialog from '@/components/LoginDialog'
import { READ_ONLY_MESSAGE, canEdit } from '@/lib/access'
import type { Access } from '@/lib/access'
import {
  IconBookmark,
  IconChevronLeft,
  IconChevronRight,
  IconFlag,
  IconGear,
  IconPencil,
  IconTable,
  IconKey,
  IconSpinner,
  IconSuitcase,
} from '@/components/icons'

/** UN member states plus observers — the denominator for "% of the world". */
const COUNTRIES_IN_WORLD = 195
/** Equatorial circumference, for putting a distance in terms anyone can feel. */
const EQUATOR_KM = 40_075
const MOON_KM = 384_400

interface PassportRouteProps {
  onLocked: () => void
  themeChoice: ThemeChoice
  onCycleTheme: () => void
  access: Access
  onSignedIn: () => void
}

export default function PassportRoute({
  onLocked,
  themeChoice,
  onCycleTheme,
  access,
  onSignedIn,
}: PassportRouteProps) {
  const { index, isLoading, error } = useAtlas()
  const queryClient = useQueryClient()
  const [showSettings, setShowSettings] = useState(false)
  const [importing, setImporting] = useState(false)
  /** The country or continent whose detail sheet is open. */
  const [coverage, setCoverage] = useState<CoverageTarget | null>(null)

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ATLAS_KEY }),
    [queryClient],
  )
  const [signingIn, setSigningIn] = useState(false)
  const editable = canEdit(access)

  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])



  const trips = useMemo(() => (index ? tripStats(index) : []), [index])

  const stats = useMemo(() => {
    if (!index) return null

    const countries = new Map<string, { name: string; visits: number; firstOn: string }>()
    const cities = new Set<string>()

    for (const place of index.payload.places) {
      const visits = index.visitsByPlace.get(place.id) ?? []
      if (!visits.length) continue

      if (place.cityName) cities.add(`${place.countryCode ?? '??'}:${place.cityName}`)
      if (!place.countryCode) continue

      const earliest = visits.reduce(
        (min, v) => (v.visitedOn < min ? v.visitedOn : min),
        visits[0]!.visitedOn,
      )
      const existing = countries.get(place.countryCode)
      countries.set(place.countryCode, {
        name: place.countryName ?? place.countryCode,
        visits: (existing?.visits ?? 0) + visits.length,
        firstOn: existing && existing.firstOn < earliest ? existing.firstOn : earliest,
      })
    }

    const countryList = [...countries.entries()]
      .map(([code, info]) => ({ code, ...info }))
      .sort((a, b) => a.firstOn.localeCompare(b.firstOn))

    // Continents are derived from the country codes rather than stored, so they
    // stay correct no matter how a place was added.
    const continentCounts = new Map<Continent, number>()
    for (const country of countryList) {
      const continent = continentOf(country.code)
      if (continent) continentCounts.set(continent, (continentCounts.get(continent) ?? 0) + 1)
    }

    // Only meaningful once somewhere has actually been returned to — with one
    // visit each, "most visited" is just an arbitrary row.
    const mostVisited = [...index.visitsByPlace.entries()]
      .map(([placeId, visits]) => ({ place: index.placesById.get(placeId), count: visits.length }))
      .filter((r) => r.place && r.count > 1)
      .sort((a, b) => b.count - a.count)[0]

    const first = index.chronological[0]
    const latest = index.chronological[index.chronological.length - 1]

    // The single longest leg between two consecutive visits — the flight you
    // would tell someone about.
    let longestHop: { km: number; from: string; to: string; placeId: string } | null = null
    for (let i = 1; i < index.chronological.length; i++) {
      const a = index.chronological[i - 1]!.place
      const b = index.chronological[i]!.place
      if (a.id === b.id) continue
      const km = haversineKm({ lng: a.lng, lat: a.lat }, { lng: b.lng, lat: b.lat })
      if (!longestHop || km > longestHop.km) {
        longestHop = { km, from: a.name, to: b.name, placeId: b.id }
      }
    }

    const perYear = new Map<number, number>()
    for (const visit of index.chronological) {
      const year = Number(visit.visitedOn.slice(0, 4))
      perYear.set(year, (perYear.get(year) ?? 0) + 1)
    }
    const years = [...perYear.entries()]
      .map(([year, count]) => ({ year, count }))
      .sort((a, b) => a.year - b.year)
    const busiestYear = [...years].sort((a, b) => b.count - a.count)[0]

    const tagCounts = new Map<string, number>()
    for (const visit of index.chronological) {
      for (const tag of visit.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
    }
    const topTags = [...tagCounts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
      .slice(0, 10)

    // "On this day" — what you were doing on today's date in earlier years.
    const now = new Date()
    const monthDay = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const onThisDay = index.chronological.filter(
      (v) => v.visitedOn.slice(5) === monthDay && v.precision === 'day',
    )

    /**
     * Cities and places per country.
     *
     * "1.5% of the world" is technically true and completely useless as
     * encouragement: it will read 1.5% for years. What actually moves is how much
     * of the country you live in you have seen — 106 of these entries are in one
     * country — so that is what gets counted.
     *
     * Counts, not percentages. There is no honest denominator for "how much of
     * India" in this data: no table of Indian cities ships with the app, and
     * inventing one would produce a number that looks precise and means nothing.
     */
    const coverage = new Map<
      string,
      { code: string; name: string; cities: Set<string>; places: number; visits: number }
    >()
    for (const place of index.payload.places) {
      const visits = index.visitsByPlace.get(place.id)?.length ?? 0
      if (!visits || !place.countryCode) continue
      const row = coverage.get(place.countryCode) ?? {
        code: place.countryCode,
        name: place.countryName ?? place.countryCode,
        cities: new Set<string>(),
        places: 0,
        visits: 0,
      }
      if (place.cityName) row.cities.add(place.cityName)
      row.places += 1
      row.visits += visits
      coverage.set(place.countryCode, row)
    }
    const countryCoverage = [...coverage.values()]
      .map((r) => ({ ...r, cityCount: r.cities.size }))
      .sort((a, b) => b.visits - a.visits)

    // Home is wherever you have been most; everything else is abroad.
    const homeCode = countryCoverage[0]?.code ?? null
    const domestic = countryCoverage.find((c) => c.code === homeCode)
    const abroad = countryCoverage.filter((c) => c.code !== homeCode)
    const abroadVisits = abroad.reduce((n, c) => n + c.visits, 0)

    // Wishes paired with their place, skipping any whose place has gone.
    const wishes = index.payload.wishes
      .map((wish) => ({ wish, place: index.placesById.get(wish.placeId) }))
      .filter((w): w is { wish: typeof w.wish; place: AtlasPlace } => Boolean(w.place))

    return {
      wishes,
      countryCoverage,
      domestic,
      abroad,
      abroadVisits,
      countries: countryList,
      continentCounts,
      cityCount: cities.size,
      placeCount: index.payload.places.filter(
        (p) => (index.visitsByPlace.get(p.id)?.length ?? 0) > 0,
      ).length,
      visitCount: index.chronological.length,
      totalKm: index.totalKm,
      first,
      latest,
      mostVisited,
      longestHop,
      years,
      busiestYear,
      topTags,
      onThisDay,
    }
  }, [index])

  if (isLoading || !index || !stats) {
    return (
      <div className="grid min-h-dvh place-items-center bg-void">
        <div className="text-accent" role="status" aria-label="Loading">
          <IconSpinner size={40} />
        </div>
      </div>
    )
  }

  const worldPercent = (stats.countries.length / COUNTRIES_IN_WORLD) * 100
  const equatorLaps = stats.totalKm / EQUATOR_KM

  return (
    /* h-dvh, not min-h-dvh.
       index.css pins html/body/#root to `height: 100dvh; overflow: hidden` so the
       full-bleed globe cannot be scrolled around. Under that, a `min-h-dvh` child
       sizes itself to its content and then gets clipped by #root — `overflow-y-auto`
       never engages because the element is never taller than itself. Giving this
       one a fixed viewport height makes it the scroll container, which is what
       lets the passport grow past one screen. */
    <div className="h-dvh overflow-y-auto overscroll-contain bg-void pb-16 pt-safe px-safe">
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-void/85 px-3 py-2.5 backdrop-blur">
        <Link
          to="/"
          aria-label="Back to the globe"
          className="grid h-11 w-11 place-items-center rounded-full text-ink-dim active:bg-raise"
        >
          <IconChevronLeft size={24} />
        </Link>
        <h1 className="text-lg font-semibold">Passport</h1>
        <ThemeToggle
          choice={themeChoice}
          onCycle={onCycleTheme}
          className="ml-auto h-11 w-11"
          size={22}
        />
        {/* Every entry, on its own page. It used to be a section that unfolded at
            the bottom of this one; it is a working list of a hundred-odd rows and it
            deserves its own screen and its own scroll. */}
        <Link
          to="/entries"
          aria-label="Every entry"
          title={editable ? 'Every entry — edit dates, trips and tags' : 'Every entry'}
          className="grid h-11 w-11 place-items-center rounded-full text-ink-dim active:bg-raise"
        >
          <IconPencil size={21} />
        </Link>
        {/* Spreadsheet import. It used to sit on the globe, but importing is
            something you do *to* the diary rather than to the map, and it belongs
            next to the other bulk tools in settings. */}
        {editable && (
          <button
            onClick={() => setImporting(true)}
            aria-label="Import a spreadsheet"
            title="Import a spreadsheet"
            className="grid h-11 w-11 place-items-center rounded-full text-ink-dim active:bg-raise"
          >
            <IconTable size={22} />
          </button>
        )}
        {editable ? (
          <button
            onClick={() => setShowSettings(true)}
            aria-label="Settings"
            title="Settings — imports, backups and trips"
            className="grid h-11 w-11 place-items-center rounded-full text-ink-dim active:bg-raise"
          >
            <IconGear size={22} />
          </button>
        ) : (
          <button
            onClick={() => setSigningIn(true)}
            aria-label="Sign in to edit"
            title={READ_ONLY_MESSAGE}
            className="grid h-11 w-11 place-items-center rounded-full text-emerald active:bg-raise"
          >
            <IconKey size={22} />
          </button>
        )}
      </header>

      <div className="space-y-7 px-4">
        {/* --- the headline number ---
            Countries visited is the one figure a passport is actually about, so
            it gets the hero treatment rather than a tile identical to five
            others. The meter makes "of the world" felt instead of read. */}
        <section className="rounded-2xl border border-accent/20 bg-gradient-to-br from-accent/10 to-transparent p-5">
          <p className="text-xs tracking-wide text-accent uppercase">Countries visited</p>
          <p className="mt-1 flex items-baseline gap-2">
            <span className="text-5xl leading-none font-semibold text-accent">
              {stats.countries.length}
            </span>
            <span className="text-sm text-ink-dim">of {COUNTRIES_IN_WORLD}</span>
          </p>
          <div
            className="mt-3 h-2 overflow-hidden rounded-full bg-raise-strong"
            role="progressbar"
            aria-valuenow={Math.round(worldPercent)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Percentage of the world visited"
          >
            <div
              className="h-full rounded-full bg-accent"
              style={{ width: `${Math.max(worldPercent, 1.5)}%` }}
            />
          </div>
          <p className="mt-1.5 text-xs text-ink-faint">
            {worldPercent.toFixed(1)}% of the world · {stats.continentCounts.size} of 7 continents
          </p>
        </section>

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat value={String(stats.cityCount)} label="cities" />
          <Stat value={String(stats.placeCount)} label="places" />
          <Stat value={String(stats.visitCount)} label="visits" />
          <Stat value={formatKm(stats.totalKm)} label="travelled" />
        </section>

        {stats.totalKm > 1000 && (
          <p className="-mt-4 px-1 text-[12px] leading-relaxed text-ink-faint">
            That is{' '}
            <span className="text-ink-dim">
              {equatorLaps < 1
                ? `${Math.round(equatorLaps * 100)}% of the way around the equator`
                : `${equatorLaps.toFixed(1)} times around the equator`}
            </span>
            , or {((stats.totalKm / MOON_KM) * 100).toFixed(1)}% of the distance to the Moon.
          </p>
        )}

        {/* --- milestones ---
            Tiles rather than full-width rows, and directly under the distance
            they belong with: these are five short facts, and five rows each
            taking a whole line pushed the rest of the passport off the screen.
            Two columns on a phone, four once there is room. */}
        <section>
          <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Milestones</h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {stats.busiestYear && stats.years.length > 1 && (
              /* The year page, the same place its bar on the graph leads to. */
              <Milestone
                label="Busiest year"
                place={String(stats.busiestYear.year)}
                to={`/year/${stats.busiestYear.year}`}
                detail={`${stats.busiestYear.count} visits`}
                accent
              />
            )}
            {stats.latest && (
              <Milestone
                label="Most recent"
                place={stats.latest.place.name}
                placeId={stats.latest.place.id}
                detail={formatVisitDate(stats.latest.visitedOn, stats.latest.precision)}
              />
            )}
            {stats.mostVisited?.place && (
              <Milestone
                label="Most visited"
                place={stats.mostVisited.place.name}
                placeId={stats.mostVisited.place.id}
                detail={`${stats.mostVisited.count} visits`}
              />
            )}
            {stats.longestHop && (
              <Milestone
                label="Longest journey"
                place={stats.longestHop.from}
                place2={stats.longestHop.to}
                placeId={stats.longestHop.placeId}
                detail={formatKm(stats.longestHop.km)}
              />
            )}
          </div>
        </section>


        {stats.onThisDay.length > 0 && (
          <section className="rounded-2xl border border-gold/20 bg-gold/5 p-4">
            <h2 className="text-xs tracking-wide text-gold uppercase">On this day</h2>
            <ul className="mt-2 space-y-1.5">
              {stats.onThisDay.map((v) => (
                <li key={v.id} className="text-sm">
                  <span className="text-ink-faint">{v.visitedOn.slice(0, 4)}</span>{' '}
                  <Link
                    to={`/?place=${v.place.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {v.place.name}
                  </Link>
                  {v.title && <span className="text-ink-dim"> — {v.title}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* The album. Sits directly under the summary, which is the order asked
            for: the numbers tell you how far, the pages tell you what it was. */}
        <PassportPages index={index} />

        {stats.years.length > 0 && <YearChart years={stats.years} />}

        {/* Straight into a single year. The chart above is tappable too, but a bar
            is not an obvious link and the years you want are usually the recent
            ones — so they get a row of their own. */}
        <section>
          <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Year in review</h2>
          <div className="flex flex-wrap gap-2">
            {[...stats.years].reverse().map(({ year, count }) => (
              <Link
                key={year}
                to={`/year/${year}`}
                className="flex items-center gap-2 rounded-xl bg-slate-veil/60 px-3.5 py-2.5 active:bg-slate-veil"
              >
                <span className="font-medium">{year}</span>
                <span className="text-[12px] text-ink-faint">{count}</span>
                <IconChevronRight size={16} />
              </Link>
            ))}
          </div>
        </section>

        {stats.wishes.length > 0 && (
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-xs tracking-wide text-violet uppercase">
              <IconBookmark size={15} />
              Want to go ({stats.wishes.length})
            </h2>
            <ul className="space-y-1.5">
              {stats.wishes.map(({ wish, place }) => (
                <li key={wish.id}>
                  <Link
                    to={`/?wish=${wish.id}`}
                    className="flex items-center gap-3 rounded-xl border border-violet/25 bg-violet/5 p-3 active:bg-violet/15"
                  >
                    <span className="shrink-0 text-violet">
                      <IconBookmark size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{place.name}</span>
                      <span className="block truncate text-sm text-ink-faint">
                        {[place.cityName, place.countryName].filter(Boolean).join(', ')}{' '}
                        {flagEmoji(place.countryCode)}
                        {wish.note ? ` · ${wish.note}` : ''}
                      </span>
                    </span>
                    <span className="shrink-0 text-ink-faint">
                      <IconChevronRight size={20} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {stats.continentCounts.size > 0 && (
          <section>
            <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Continents</h2>
            {/* Every continent, not only the ones you have been to: the empty
                ones are the interesting half of this list, and tapping one shows
                which of its countries are still waiting. */}
            <div className="flex flex-wrap gap-2">
              {CONTINENTS.map((continent) => {
                const count = stats.continentCounts.get(continent) ?? 0
                return (
                  <button
                    key={continent}
                    onClick={() => setCoverage({ kind: 'continent', name: continent })}
                    className={`rounded-full px-3 py-1.5 text-sm active:scale-95 ${
                      count > 0 ? 'bg-slate-veil/60' : 'bg-slate-veil/25 text-ink-faint'
                    }`}
                  >
                    {continent}{' '}
                    <span className={count > 0 ? 'text-ink-faint' : ''}>{count}</span>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {/* --- coverage ---
            The per-country breakdown, which is the number that actually changes
            as you travel. */}
        {stats.countryCoverage.length > 0 && (
          <section>
            <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Coverage</h2>

            {stats.domestic && (
              <p className="mb-2 px-1 text-[13px] leading-relaxed text-ink-dim">
                <span className="font-semibold text-ink">
                  {stats.domestic.cityCount}{' '}
                  {stats.domestic.cityCount === 1 ? 'city' : 'cities'}
                </span>{' '}
                in {stats.domestic.name}, and{' '}
                <span className="font-semibold text-ink">{stats.abroadVisits}</span>{' '}
                {stats.abroadVisits === 1 ? 'entry' : 'entries'} abroad across{' '}
                {stats.abroad.length} {stats.abroad.length === 1 ? 'country' : 'countries'}.
              </p>
            )}

            <ul className="space-y-1.5">
              {stats.countryCoverage.map((c) => (
                <li key={c.code}>
                <button
                  onClick={() => setCoverage({ kind: 'country', code: c.code })}
                  className="flex w-full items-center gap-3 rounded-xl bg-slate-veil/60 p-3 text-left active:bg-slate-veil"
                >
                  <span className="shrink-0 text-2xl leading-none">{flagEmoji(c.code)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.name}</span>
                    <span className="block text-[12px] text-ink-faint">
                      {c.cityCount} {c.cityCount === 1 ? 'city' : 'cities'} · {c.places}{' '}
                      {c.places === 1 ? 'place' : 'places'} · {c.visits}{' '}
                      {c.visits === 1 ? 'visit' : 'visits'}
                    </span>
                  </span>
                  {/* A bar relative to your own best country, not to the world —
                      it answers "where have I spent my travelling", which is a
                      question this data can actually answer. */}
                  <span className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-raise-strong">
                    <span
                      className="block h-full rounded-full bg-accent"
                      style={{
                        width: `${Math.max((c.visits / (stats.countryCoverage[0]?.visits || 1)) * 100, 4)}%`,
                      }}
                    />
                  </span>
                  <IconChevronRight size={18} className="shrink-0 text-ink-faint" />
                </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h2 className="mb-2 flex items-center gap-2 text-xs tracking-wide text-ink-faint uppercase">
            <IconFlag size={15} />
            Flags collected
          </h2>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {stats.countries.map((c) => (
              <button
                key={c.code}
                onClick={() => setCoverage({ kind: 'country', code: c.code })}
                title={`${c.name} — first visited ${c.firstOn}, ${c.visits} visit${c.visits === 1 ? '' : 's'}`}
                className="flex flex-col items-center rounded-xl bg-slate-veil/60 p-2.5 active:scale-95"
              >
                <span className="text-3xl leading-none">{flagEmoji(c.code)}</span>
                <span className="mt-1.5 w-full truncate text-center text-[11px] text-ink-dim">
                  {c.name}
                </span>
                <span className="text-[10px] text-ink-faint">
                  {c.firstOn.slice(0, 4)} · {c.visits}
                </span>
              </button>
            ))}
          </div>
        </section>

        {stats.topTags.length > 0 && (
          <section>
            <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Most used tags</h2>
            <div className="flex flex-wrap gap-1.5">
              {stats.topTags.map(({ tag, count }) => (
                <button
                  key={tag}
                  onClick={() => setCoverage({ kind: 'tag', tag })}
                  className="rounded-full bg-accent/10 px-2.5 py-1 text-[13px] text-accent active:scale-95"
                >
                  {tag} <span className="opacity-60">{count}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* --- trips ---
            Now that visits group under a journey, the journey itself is worth
            totalling: how long you were away, how far you went, how many
            countries it touched. */}
        {trips.length > 0 && (
          <section>
            <h2 className="mb-2 flex items-center gap-2 text-xs tracking-wide text-ink-faint uppercase">
              <IconSuitcase size={15} />
              Trips
            </h2>
            <ul className="space-y-2">
              {trips.map((t) => (
                <li key={t.trip.id}>
                <button
                  onClick={() => setCoverage({ kind: 'trip', id: t.trip.id })}
                  className="w-full rounded-xl bg-slate-veil/60 p-3.5 text-left active:bg-slate-veil"
                >
                  <p className="flex items-center gap-1.5 font-medium">
                    <span className="min-w-0 flex-1 truncate">{t.trip.title}</span>
                    <span className="shrink-0 text-ink-faint">
                      <IconChevronRight size={17} />
                    </span>
                  </p>
                  <p className="mt-0.5 text-[12px] text-ink-faint">
                    {formatVisitDate(t.firstOn, 'day')}
                    {t.lastOn !== t.firstOn ? ` – ${formatVisitDate(t.lastOn, 'day')}` : ''}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                    {t.days !== null && (
                      <span>
                        <span className="font-semibold">{t.days}</span>{' '}
                        <span className="text-ink-faint">{t.days === 1 ? 'day' : 'days'} away</span>
                      </span>
                    )}
                    <span>
                      <span className="font-semibold">{t.placeCount}</span>{' '}
                      <span className="text-ink-faint">
                        {t.placeCount === 1 ? 'place' : 'places'}
                      </span>
                    </span>
                    <span>
                      <span className="font-semibold">{formatKm(t.km)}</span>{' '}
                      <span className="text-ink-faint">covered</span>
                    </span>
                    <span className="flex items-center gap-1">
                      {t.countries.map((c) => (
                        <span key={c} title={c}>
                          {flagEmoji(c)}
                        </span>
                      ))}
                    </span>
                  </div>
                </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="px-1 text-[11px] leading-relaxed text-ink-faint">
          Tap a flag, a country, a continent, a trip or a tag to see what is inside it. The
          pencil at the top opens every entry for editing; imports, backups and trip names
          live behind the gear.
        </p>
      </div>

      {signingIn && (
        <LoginDialog
          onUnlocked={() => {
            setSigningIn(false)
            onSignedIn()
          }}
          onClose={() => setSigningIn(false)}
        />
      )}

      {showSettings && (
        <Settings
          index={index}
          themeChoice={themeChoice}
          onCycleTheme={onCycleTheme}
          onChanged={refresh}
          onClose={() => setShowSettings(false)}
        />
      )}

      {coverage && (
        <CoverageDetail
          index={index}
          target={coverage}
          onClose={() => setCoverage(null)}
          // Swaps the sheet's subject in place rather than stacking a second one:
          // from a continent you drill into a country, and Close returns you to
          // the passport either way.
          onPickCountry={(code) => setCoverage({ kind: 'country', code })}
        />
      )}

      {importing && (
        <BulkImport
          trips={index.payload.trips}
          onClose={() => setImporting(false)}
          onImported={refresh}
        />
      )}
    </div>
  )
}

/**
 * Visits per year.
 *
 * A bar chart because the question is magnitude over discrete periods, and one
 * series because there is only one thing being counted — so there is no legend
 * and no second axis, only the bars, a recessive baseline and the peak labelled.
 * Reading a specific year is done by hovering or tapping, which puts the exact
 * figure in one fixed readout line rather than printing a number over every bar.
 */
function YearChart({ years }: { years: { year: number; count: number }[] }) {
  const [active, setActive] = useState<number | null>(null)
  const navigate = useNavigate()
  const max = Math.max(...years.map((y) => y.count))
  const peak = years.reduce((best, y) => (y.count > best.count ? y : best), years[0]!)
  const shown = active !== null ? years.find((y) => y.year === active) : null

  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-xs tracking-wide text-ink-faint uppercase">Visits by year</h2>
        {/* One readout, always in the same place, so a value never covers a bar. */}
        <p className="text-[12px] text-ink-dim" aria-live="polite">
          {shown
            ? `${shown.year} · ${shown.count} visit${shown.count === 1 ? '' : 's'} — tap for the year`
            : `peak ${peak.year} · ${peak.count}`}
        </p>
      </div>

      <div
        className="flex h-28 items-end gap-[3px] rounded-xl bg-slate-veil/40 px-2 pt-2"
        onMouseLeave={() => setActive(null)}
      >
        {years.map(({ year, count }) => (
          <button
            key={year}
            type="button"
            onMouseEnter={() => setActive(year)}
            onFocus={() => setActive(year)}
            onBlur={() => setActive(null)}
            onClick={() => navigate(`/year/${year}`)}
            // The hit target is the full column height, not just the bar, so a
            // thin year is still tappable with a thumb. Capped in width because
            // flex-1 alone turns a two-year diary into two enormous slabs that
            // read as a broken chart rather than as data.
            className="group relative flex h-full min-w-0 max-w-14 flex-1 items-end"
            aria-label={`${year} in review: ${count} visit${count === 1 ? '' : 's'}`}
            title={`${year} in review`}
          >
            <span
              className={`w-full rounded-t-[4px] transition-colors ${
                active === year ? 'bg-accent' : 'bg-accent-deep'
              }`}
              // Anchored to the baseline; a minimum so a single-visit year is
              // still a visible mark rather than a hairline.
              style={{ height: `${Math.max((count / max) * 100, 6)}%` }}
            />
          </button>
        ))}
      </div>

      <div className="mt-1 flex justify-between px-2 text-[10px] text-ink-faint">
        <span>{years[0]!.year}</span>
        <span>{years[years.length - 1]!.year}</span>
      </div>
    </section>
  )
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-2xl bg-slate-veil/60 p-4 text-center">
      <p className="text-2xl font-semibold">{value}</p>
      <p className="text-xs text-ink-faint">{label}</p>
    </div>
  )
}

/**
 * One milestone, as a tile.
 *
 * `place` is allowed two lines before it clips, because a milestone is usually an
 * airport with a nine-word name and truncating it to "Netaji Subhash…" defeats the
 * point of naming it at all.
 */
function Milestone({
  label,
  place,
  place2,
  placeId,
  to,
  detail,
  accent,
}: {
  label: string
  place: string
  /** The far end of a journey. Given a line of its own rather than joined with an
   *  arrow: "Netaji Subhash Chandra Bose International Airport → مطار زايد الدولي"
   *  clamped to two lines showed only the first airport, which is the one piece of
   *  a longest-journey tile that is not the point. */
  place2?: string
  placeId?: string
  /** An explicit destination, for milestones that are not a place. */
  to?: string
  detail: string
  accent?: boolean
}) {
  return (
    <Link
      to={to ?? `/?place=${placeId}`}
      className="flex h-full flex-col items-center rounded-xl bg-slate-veil/60 p-3 text-center active:bg-slate-veil"
    >
      <span className="text-[10px] leading-tight tracking-wide text-ink-faint uppercase">
        {label}
      </span>
      <span
        className={`mt-1 text-sm leading-snug font-medium ${accent ? 'text-accent' : ''}`}
      >
        <span className={place2 ? 'line-clamp-1' : 'line-clamp-2'}>{place}</span>
        {place2 && (
          <span className="line-clamp-1 text-ink-dim">
            <span aria-hidden>→ </span>
            {place2}
          </span>
        )}
      </span>
      <span className="mt-auto pt-1 text-[11px] text-ink-dim">{detail}</span>
    </Link>
  )
}

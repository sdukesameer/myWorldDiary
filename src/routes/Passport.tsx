import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import PassportPages from '@/components/PassportPages'
import Settings from '@/components/Settings'
import type { AtlasPlace } from '@shared/types'
import { useAtlas, ATLAS_KEY } from '@/hooks/useAtlas'
import { formatVisitDate } from '@/lib/atlas'
import { continentOf, CONTINENTS } from '@/lib/continents'
import type { Continent } from '@/lib/continents'
import { flagEmoji, formatKm, haversineKm } from '@/lib/geo'
import { UnauthorizedError, api } from '@/lib/api'
import ThemeToggle from '@/components/ThemeToggle'
import type { ThemeChoice } from '@/lib/theme'
import { tripStats } from '@/lib/trips'
import LoginDialog from '@/components/LoginDialog'
import { READ_ONLY_MESSAGE, canEdit } from '@/lib/access'
import type { Access } from '@/lib/access'
import {
  IconBookmark,
  IconChevronLeft,
  IconCheck,
  IconChevronRight,
  IconFlag,
  IconGear,
  IconKey,
  IconSpinner,
  IconSuitcase,
  IconTrash,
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
  const [showAllVisits, setShowAllVisits] = useState(false)
  /** Entry ids ticked for deletion. */
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ATLAS_KEY }),
    [queryClient],
  )
  const [signingIn, setSigningIn] = useState(false)
  const editable = canEdit(access)

  /**
   * Edits made in the list but not yet written.
   *
   * Held here rather than saved per keystroke: retagging twelve entries is one
   * decision, and a request per character would be both slow and impossible to
   * undo. The bar at the bottom is the commit point, and nothing reaches the
   * database until it is pressed.
   */
  const [edits, setEdits] = useState<
    Map<string, { visitedOn?: string; tripId?: string | null; tags?: string[] }>
  >(new Map())
  const [saving, setSaving] = useState(false)

  const editOne = useCallback(
    (id: string, change: { visitedOn?: string; tripId?: string | null; tags?: string[] }) => {
      setEdits((prev) => {
        const next = new Map(prev)
        next.set(id, { ...next.get(id), ...change })
        return next
      })
    },
    [],
  )

  /**
   * Writes the pending edits.
   *
   * One request per distinct change rather than one per row: twelve entries moved
   * to the same trip is a single call. Rows are grouped by the exact change made,
   * which for the common case — tick a run of entries, set one trip — collapses to
   * one round trip.
   */
  const saveEdits = useCallback(async () => {
    if (!edits.size || saving) return
    setSaving(true)
    try {
      const byChange = new Map<string, { ids: string[]; set: Record<string, unknown> }>()
      for (const [id, change] of edits) {
        const key = JSON.stringify(change)
        const bucket = byChange.get(key)
        if (bucket) bucket.ids.push(id)
        else byChange.set(key, { ids: [id], set: change as Record<string, unknown> })
      }
      for (const { ids, set } of byChange.values()) {
        await api.patchVisits(ids, set)
      }
      setEdits(new Map())
      setSelected(new Set())
      refresh()
    } catch (err) {
      if (err instanceof UnauthorizedError) onLocked()
      else window.alert('Could not save those changes.')
    } finally {
      setSaving(false)
    }
  }, [edits, saving, refresh, onLocked])

  /** Applies one change to every ticked row at once. */
  const applyToSelected = useCallback(
    (change: { visitedOn?: string; tripId?: string | null; tags?: string[] }) => {
      setEdits((prev) => {
        const next = new Map(prev)
        for (const id of selected) next.set(id, { ...next.get(id), ...change })
        return next
      })
    },
    [selected],
  )

  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])



  const allSelected = Boolean(index) && selected.size === index!.chronological.length

  const toggleOne = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleAll = useCallback(() => {
    if (!index) return
    setSelected((prev) =>
      prev.size === index.chronological.length
        ? new Set()
        : new Set(index.chronological.map((v) => v.id)),
    )
  }, [index])

  /**
   * Removes every ticked entry in one request.
   *
   * One confirm for the whole selection rather than one per row — the point of
   * selecting twelve things is not to then answer twelve dialogs.
   */
  const deleteSelected = useCallback(async () => {
    const ids = [...selected]
    if (!ids.length || deleting) return
    if (
      !window.confirm(
        `Delete ${ids.length} ${ids.length === 1 ? 'entry' : 'entries'}? This cannot be undone.`,
      )
    ) {
      return
    }

    setDeleting(true)
    try {
      await api.deleteVisits(ids)
      setSelected(new Set())
      refresh()
    } catch (err) {
      if (err instanceof UnauthorizedError) onLocked()
      else window.alert('Could not delete those entries. Nothing was changed.')
    } finally {
      setDeleting(false)
    }
  }, [selected, deleting, refresh, onLocked])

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
            <div className="flex flex-wrap gap-2">
              {CONTINENTS.filter((c) => stats.continentCounts.has(c)).map((continent) => (
                <span
                  key={continent}
                  className="rounded-full bg-slate-veil/60 px-3 py-1.5 text-sm"
                >
                  {continent}{' '}
                  <span className="text-ink-faint">{stats.continentCounts.get(continent)}</span>
                </span>
              ))}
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
                <li
                  key={c.code}
                  className="flex items-center gap-3 rounded-xl bg-slate-veil/60 p-3"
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
              <div
                key={c.code}
                title={`${c.name} — first visited ${c.firstOn}, ${c.visits} visit${c.visits === 1 ? '' : 's'}`}
                className="flex flex-col items-center rounded-xl bg-slate-veil/60 p-2.5"
              >
                <span className="text-3xl leading-none">{flagEmoji(c.code)}</span>
                <span className="mt-1.5 w-full truncate text-center text-[11px] text-ink-dim">
                  {c.name}
                </span>
                <span className="text-[10px] text-ink-faint">
                  {c.firstOn.slice(0, 4)} · {c.visits}
                </span>
              </div>
            ))}
          </div>
        </section>

        {stats.topTags.length > 0 && (
          <section>
            <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Most used tags</h2>
            <div className="flex flex-wrap gap-1.5">
              {stats.topTags.map(({ tag, count }) => (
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
                <li key={t.trip.id} className="rounded-xl bg-slate-veil/60 p-3.5">
                  <p className="font-medium">{t.trip.title}</p>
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
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="space-y-2">
          <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Milestones</h2>

          {stats.first && (
            <Milestone
              label="First entry"
              place={stats.first.place.name}
              placeId={stats.first.place.id}
              detail={formatVisitDate(stats.first.visitedOn, stats.first.precision)}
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
              label="Longest single journey"
              place={`${stats.longestHop.from} → ${stats.longestHop.to}`}
              placeId={stats.longestHop.placeId}
              detail={formatKm(stats.longestHop.km)}
            />
          )}
          {stats.busiestYear && stats.years.length > 1 && (
            <div className="flex items-center justify-between rounded-xl bg-slate-veil/60 p-3.5">
              <span>
                <span className="block text-[11px] tracking-wide text-ink-faint uppercase">
                  Busiest year
                </span>
                <span className="font-medium">{stats.busiestYear.year}</span>
              </span>
              <span className="text-sm text-ink-dim">{stats.busiestYear.count} visits</span>
            </div>
          )}
        </section>

        {/* --- every entry ---
            Collapsed by default: a long diary would otherwise push the stats
            above off the top of a phone screen for no one's benefit. */}
        <section>
          <button
            onClick={() => setShowAllVisits((v) => !v)}
            aria-expanded={showAllVisits}
            className="flex w-full items-center justify-between rounded-xl bg-slate-veil/60 p-3.5 text-left active:bg-slate-veil"
          >
            <span>
              <span className="block font-medium">Every entry</span>
              <span className="text-sm text-ink-faint">
                All {stats.visitCount} visits, newest first
              </span>
            </span>
            <span className={`text-ink-faint transition-transform ${showAllVisits ? 'rotate-90' : ''}`}>
              <IconChevronRight size={20} />
            </span>
          </button>

          {showAllVisits && (
            <>
              <div
                className={`mt-2 flex items-center justify-between px-3 text-[12px] ${
                  editable ? '' : 'hidden'
                }`}
              >
                <button onClick={toggleAll} className="font-medium text-accent">
                  {allSelected ? 'Clear selection' : `Select all ${index.chronological.length}`}
                </button>
                {selected.size > 0 && (
                  <span className="text-ink-faint">{selected.size} selected</span>
                )}
              </div>

              {/* One change, applied to everything ticked. */}
              {selected.size > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-2 rounded-xl bg-void/50 p-2.5">
                  <select
                    onChange={(e) => {
                      applyToSelected({ tripId: e.target.value || null })
                      e.currentTarget.selectedIndex = 0
                    }}
                    aria-label={`Set the trip for ${selected.size} entries`}
                    className="field field-sm min-w-0 flex-1 text-[12px]"
                  >
                    <option value="__">Move {selected.size} to a trip…</option>
                    <option value="">No trip</option>
                    {[...index.tripsById.values()].map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder={`Set tags on ${selected.size}…`}
                    aria-label="Tags for the selected entries"
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return
                      e.preventDefault()
                      const tags = e.currentTarget.value
                        .split(/[,;|]/)
                        .map((t) => t.trim().toLowerCase())
                        .filter(Boolean)
                      if (tags.length) applyToSelected({ tags })
                      e.currentTarget.value = ''
                    }}
                    className="field field-sm min-w-0 flex-1 text-[12px]"
                  />
                </div>
              )}

              <ol className="mt-1 space-y-1">
                {[...index.chronological].reverse().map((visit) => {
                  const isChecked = selected.has(visit.id)
                  return (
                    <li key={visit.id}>
                      <div
                        className={`flex items-center gap-2 rounded-lg pr-3 transition-colors ${
                          edits.has(visit.id)
                            ? 'bg-gold/10 ring-1 ring-gold/30'
                            : isChecked
                              ? 'bg-accent/10'
                              : ''
                        }`}
                      >
                        {/* A real checkbox, so the whole row stays a link and the
                            two actions never fight over the same tap. */}
                        <label
                          className={`grid h-11 w-11 shrink-0 cursor-pointer place-items-center ${
                            editable ? '' : 'hidden'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleOne(visit.id)}
                            aria-label={`Select ${visit.place.name}, ${formatVisitDate(visit.visitedOn, visit.precision)}`}
                            className="h-[18px] w-[18px] accent-[var(--color-accent)]"
                          />
                        </label>
                        {editable ? (
                          /* Date and trip are editable in place; the place itself is
                             not — that is what the entry *is*, and changing it here
                             would be a way to silently move a memory. */
                          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 py-1.5">
                            <input
                              type="date"
                              value={edits.get(visit.id)?.visitedOn ?? visit.visitedOn}
                              onChange={(e) => editOne(visit.id, { visitedOn: e.target.value })}
                              aria-label={`Date for ${visit.place.name}`}
                              className="field field-sm w-[9.5rem] shrink-0"
                            />
                            <Link
                              to={`/?place=${visit.place.id}`}
                              className="min-w-0 flex-1 truncate text-sm underline-offset-2 hover:underline"
                            >
                              {visit.place.name}
                              {visit.title && (
                                <span className="text-ink-faint"> — {visit.title}</span>
                              )}
                            </Link>
                            <select
                              value={edits.get(visit.id)?.tripId ?? visit.tripId ?? ''}
                              onChange={(e) =>
                                editOne(visit.id, { tripId: e.target.value || null })
                              }
                              aria-label={`Trip for ${visit.place.name}`}
                              className="field field-sm w-36 shrink-0 text-[12px]"
                            >
                              <option value="">No trip</option>
                              {[...index.tripsById.values()].map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.title}
                                </option>
                              ))}
                            </select>
                            <input
                              value={(edits.get(visit.id)?.tags ?? visit.tags).join(', ')}
                              onChange={(e) =>
                                editOne(visit.id, {
                                  tags: e.target.value
                                    .split(/[,;|]/)
                                    .map((t) => t.trim().toLowerCase())
                                    .filter(Boolean),
                                })
                              }
                              placeholder="tags"
                              aria-label={`Tags for ${visit.place.name}`}
                              className="field field-sm w-40 shrink-0 text-[12px]"
                            />
                            <span className="shrink-0 text-sm">
                              {flagEmoji(visit.place.countryCode)}
                            </span>
                          </div>
                        ) : (
                          <Link
                            to={`/?place=${visit.place.id}`}
                            className="flex min-w-0 flex-1 items-baseline gap-3 py-2"
                          >
                            <span className="w-24 shrink-0 text-[12px] text-ink-faint">
                              {formatVisitDate(visit.visitedOn, visit.precision)}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-sm">
                              {visit.place.name}
                              {visit.title && (
                                <span className="text-ink-faint"> — {visit.title}</span>
                              )}
                            </span>
                            <span className="shrink-0 text-sm">
                              {flagEmoji(visit.place.countryCode)}
                            </span>
                          </Link>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </>
          )}
        </section>

        <p className="px-1 text-[11px] leading-relaxed text-ink-faint">
          Imports, backups and trip names live behind the gear at the top.
        </p>
      </div>

      {/* --- delete bar ---
          Appears the moment anything is ticked and floats above the scrolling
          list, so the action stays reachable however far down you have selected. */}
      {edits.size > 0 && (
        <div
          role="region"
          aria-label="Unsaved changes"
          className="fixed inset-x-0 bottom-0 z-30 px-3 pb-safe"
        >
          <div className="glass mx-auto mb-3 flex max-w-lg items-center gap-3 rounded-2xl px-3 py-2.5">
            <button
              onClick={() => setEdits(new Map())}
              className="tap-target px-2 text-sm text-ink-dim"
            >
              Discard
            </button>
            <span className="min-w-0 flex-1 truncate text-sm">
              {edits.size} {edits.size === 1 ? 'entry' : 'entries'} changed
            </span>
            <button
              onClick={saveEdits}
              disabled={saving}
              className="flex shrink-0 items-center gap-2 rounded-xl bg-accent px-4 py-2.5 font-medium text-void disabled:opacity-50"
            >
              {saving ? <IconSpinner size={18} /> : <IconCheck size={18} />}
              Save
            </button>
          </div>
        </div>
      )}

      {selected.size > 0 && edits.size === 0 && (
        <div
          role="region"
          aria-label="Selected entries"
          className="fixed inset-x-0 bottom-0 z-30 px-3 pb-safe"
        >
          <div className="glass mx-auto mb-3 flex max-w-lg items-center gap-3 rounded-2xl px-3 py-2.5">
            <button
              onClick={() => setSelected(new Set())}
              className="tap-target px-2 text-sm text-ink-dim"
            >
              Cancel
            </button>
            <span className="min-w-0 flex-1 truncate text-sm">
              {selected.size} {selected.size === 1 ? 'entry' : 'entries'} selected
            </span>
            <button
              onClick={deleteSelected}
              disabled={deleting}
              className="flex shrink-0 items-center gap-2 rounded-xl bg-rose px-4 py-2.5 font-medium text-void disabled:opacity-50"
            >
              {deleting ? <IconSpinner size={18} /> : <IconTrash size={18} />}
              Delete
            </button>
          </div>
        </div>
      )}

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

function Milestone({
  label,
  place,
  placeId,
  detail,
}: {
  label: string
  place: string
  placeId: string
  detail: string
}) {
  return (
    <Link
      to={`/?place=${placeId}`}
      className="flex items-center justify-between gap-3 rounded-xl bg-slate-veil/60 p-3.5 active:bg-slate-veil"
    >
      <span className="min-w-0">
        <span className="block text-[11px] tracking-wide text-ink-faint uppercase">{label}</span>
        <span className="block truncate font-medium">{place}</span>
      </span>
      <span className="shrink-0 text-sm text-ink-dim">{detail}</span>
    </Link>
  )
}

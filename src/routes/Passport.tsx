import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import ImportReview from '@/components/ImportReview'
import { useAtlas, ATLAS_KEY } from '@/hooks/useAtlas'
import { formatVisitDate } from '@/lib/atlas'
import { flagEmoji, formatKm } from '@/lib/geo'
import { UnauthorizedError, api } from '@/lib/api'

/** UN member states plus observers — the denominator for "% of the world". */
const COUNTRIES_IN_WORLD = 195

export default function PassportRoute({ onLocked }: { onLocked: () => void }) {
  const { index, isLoading, error } = useAtlas()
  const queryClient = useQueryClient()
  const [importing, setImporting] = useState(false)

  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])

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

    // Only meaningful once somewhere has actually been returned to — with one
    // visit each, "most visited" is just an arbitrary row.
    const mostVisited = [...index.visitsByPlace.entries()]
      .map(([placeId, visits]) => ({ place: index.placesById.get(placeId), count: visits.length }))
      .filter((r) => r.place && r.count > 1)
      .sort((a, b) => b.count - a.count)[0]

    const first = index.chronological[0]
    const latest = index.chronological[index.chronological.length - 1]

    // "On this day" — what you were doing on today's date in earlier years.
    const now = new Date()
    const monthDay = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const onThisDay = index.chronological.filter(
      (v) => v.visitedOn.slice(5) === monthDay && v.precision === 'day',
    )

    return {
      countries: [...countries.entries()]
        .map(([code, info]) => ({ code, ...info }))
        .sort((a, b) => a.firstOn.localeCompare(b.firstOn)),
      cityCount: cities.size,
      placeCount: index.payload.places.filter((p) => (index.visitsByPlace.get(p.id)?.length ?? 0) > 0)
        .length,
      visitCount: index.chronological.length,
      totalKm: index.totalKm,
      first,
      latest,
      mostVisited,
      onThisDay,
    }
  }, [index])

  if (isLoading || !index || !stats) {
    return (
      <div className="grid min-h-dvh place-items-center bg-void">
        <div className="animate-pulse text-3xl" aria-label="Loading">
          🛂
        </div>
      </div>
    )
  }

  const worldPercent = ((stats.countries.length / COUNTRIES_IN_WORLD) * 100).toFixed(1)

  return (
    <div className="min-h-dvh overflow-y-auto bg-void pb-12 pt-safe px-safe">
      <header className="sticky top-0 z-10 flex items-center gap-3 bg-void/80 px-4 py-3 backdrop-blur">
        <Link to="/" aria-label="Back to the globe" className="tap-target -ml-2 grid place-items-center px-2 text-ink-dim">
          ‹
        </Link>
        <h1 className="text-lg font-semibold">Passport</h1>
        <a
          href={api.exportUrl('json')}
          download
          className="tap-target ml-auto grid place-items-center px-2 text-sm text-ink-faint"
          title="Download a full backup"
        >
          ⤓
        </a>
      </header>

      <div className="space-y-6 px-4">
        <section className="grid grid-cols-2 gap-3">
          <Stat value={String(stats.countries.length)} label="countries" accent />
          <Stat value={`${worldPercent}%`} label="of the world" />
          <Stat value={String(stats.cityCount)} label="cities" />
          <Stat value={String(stats.placeCount)} label="places" />
          <Stat value={String(stats.visitCount)} label="visits" />
          <Stat value={formatKm(stats.totalKm)} label="travelled" />
        </section>

        {stats.onThisDay.length > 0 && (
          <section className="rounded-2xl border border-gold/20 bg-gold/5 p-4">
            <h2 className="text-xs tracking-wide text-gold uppercase">On this day</h2>
            <ul className="mt-2 space-y-1.5">
              {stats.onThisDay.map((v) => (
                <li key={v.id} className="text-sm">
                  <span className="text-ink-faint">{v.visitedOn.slice(0, 4)}</span>{' '}
                  <Link to={`/?place=${v.place.id}`} className="font-medium underline-offset-2 hover:underline">
                    {v.place.name}
                  </Link>
                  {v.title && <span className="text-ink-dim"> — {v.title}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">
            Flags collected
          </h2>
          <div className="flex flex-wrap gap-2">
            {stats.countries.map((c) => (
              <div
                key={c.code}
                title={`${c.name} — first visited ${c.firstOn}`}
                className="flex min-w-[86px] flex-1 flex-col items-center rounded-xl bg-slate-veil/60 p-2.5"
              >
                <span className="text-2xl">{flagEmoji(c.code)}</span>
                <span className="mt-1 truncate text-[11px] text-ink-dim">{c.name}</span>
                <span className="text-[10px] text-ink-faint">{c.firstOn.slice(0, 4)}</span>
              </div>
            ))}
          </div>
        </section>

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
        </section>

        <section>
          <h2 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Your data</h2>
          <div className="space-y-2">
            <button
              onClick={() => setImporting(true)}
              className="flex w-full items-center justify-between rounded-xl bg-slate-veil/60 p-3.5 text-left active:bg-slate-veil"
            >
              <span>
                <span className="block font-medium">Import from Google Takeout</span>
                <span className="text-sm text-ink-faint">
                  Backfill years of travel from your photos' location data
                </span>
              </span>
              <span className="text-ink-faint">›</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <a
                href={api.exportUrl('json')}
                download
                className="rounded-xl bg-slate-veil/60 p-3.5 text-center text-sm active:bg-slate-veil"
              >
                Backup (.json)
              </a>
              <a
                href={api.exportUrl('geojson')}
                download
                className="rounded-xl bg-slate-veil/60 p-3.5 text-center text-sm active:bg-slate-veil"
              >
                Export (.geojson)
              </a>
            </div>
            <p className="px-1 text-[11px] leading-relaxed text-ink-faint">
              Your travel history is yours. The JSON backup restores everything; the GeoJSON opens
              in any mapping tool.
            </p>
          </div>
        </section>
      </div>

      {importing && (
        <ImportReview
          onClose={() => setImporting(false)}
          onImported={() => queryClient.invalidateQueries({ queryKey: ATLAS_KEY })}
        />
      )}
    </div>
  )
}

function Stat({ value, label, accent }: { value: string; label: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl bg-slate-veil/60 p-4">
      <p className={`text-2xl font-semibold ${accent ? 'text-accent' : ''}`}>{value}</p>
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
      className="flex items-center justify-between rounded-xl bg-slate-veil/60 p-3.5 active:bg-slate-veil"
    >
      <span>
        <span className="block text-[11px] tracking-wide text-ink-faint uppercase">{label}</span>
        <span className="font-medium">{place}</span>
      </span>
      <span className="text-sm text-ink-dim">{detail}</span>
    </Link>
  )
}

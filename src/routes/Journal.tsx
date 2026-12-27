import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { AtlasPlace } from '@shared/types'
import { useAtlas } from '@/hooks/useAtlas'
import type { AtlasIndex, VisitWithPlace } from '@/lib/atlas'
import { formatVisitRange } from '@/lib/atlas'
import { visitedCities } from '@/lib/cityGroups'
import { UnauthorizedError, api } from '@/lib/api'
import type { Access } from '@/lib/access'
import { canEdit } from '@/lib/access'
import { flagEmoji, formatKm } from '@/lib/geo'
import { tripStats } from '@/lib/trips'
import { prefersReducedMotion } from '@/lib/viewport'
import { pushStatus } from '@/lib/push'
import { InstallNudge } from '@/components/InstallApp'
import {
  IconBell,
  IconBookmark,
  IconChevronRight,
  IconCompass,
  IconPlus,
  IconSearch,
  IconStar,
  IconSuitcase,
  IconTable,
  IconX,
  IconCalendar,
  IconPin,
} from '@/components/icons'

/** UN member states plus observers — the denominator for "% of the world". */
const COUNTRIES_IN_WORLD = 195
const PAGE = 24

interface JournalProps {
  onLocked: () => void
  access: Access
}

/**
 * The journal: the diary read as a diary.
 *
 * The globe answers "where", the passport answers "how much". This answers
 * "what do I remember" — the memories themselves, newest first, with their
 * photos and notes, and the ones whose anniversary falls around today pulled to
 * the top. It is also where the app greets you, so it carries the few prompts
 * worth making (install, reminders) without nagging elsewhere.
 */
export default function JournalRoute({ onLocked, access }: JournalProps) {
  const { index, error, isLoading } = useAtlas()
  const editable = canEdit(access)

  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])

  return (
    <div className="h-dvh overflow-y-auto overscroll-contain bg-void">
      <div className="mx-auto max-w-5xl pt-safe pb-nav">
        {isLoading || !index ? (
          <JournalSkeleton />
        ) : (
          <JournalBody index={index} editable={editable} />
        )}
      </div>
    </div>
  )
}

function JournalBody({ index, editable }: { index: AtlasIndex; editable: boolean }) {
  const navigate = useNavigate()
  const now = useMemo(() => new Date(), [])
  const memories = useMemo(() => [...index.chronological].reverse(), [index])
  const trips = useMemo(() => tripStats(index).sort((a, b) => b.lastOn.localeCompare(a.lastOn)), [index])

  const stats = useMemo(() => {
    const cityOf = visitedCities(index)
    const countries = new Set<string>()
    const cities = new Set<string>()
    let places = 0
    for (const place of index.payload.places) {
      if (!(index.visitsByPlace.get(place.id) ?? []).length) continue
      places += 1
      if (place.countryCode) countries.add(place.countryCode)
      const city = cityOf.get(place.id)
      if (city) cities.add(city.key)
    }
    return { countries: countries.size, cities: cities.size, places }
  }, [index])

  /**
   * Memories from around today's date in earlier years — the exact day first,
   * then the rest of the week either side. Only visits whose day is known.
   */
  const aroundToday = useMemo(() => {
    const year = now.getFullYear()
    const dayOfYear = (m: number, d: number) => Date.UTC(2001, m - 1, d) / 86_400_000
    const today = dayOfYear(now.getMonth() + 1, now.getDate())
    const seen = new Set<string>()
    return memories
      .filter((v) => v.precision === 'day' && Number(v.visitedOn.slice(0, 4)) < year)
      .map((v) => {
        const diff = Math.abs(dayOfYear(Number(v.visitedOn.slice(5, 7)), Number(v.visitedOn.slice(8, 10))) - today)
        return { v, diff: Math.min(diff, 365 - diff) }
      })
      .filter(({ diff }) => diff <= 7)
      .sort((a, b) => a.diff - b.diff || b.v.visitedOn.localeCompare(a.v.visitedOn))
      .filter(({ v }) => (seen.has(v.placeId) ? false : (seen.add(v.placeId), true)))
      .slice(0, 8)
  }, [memories, now])

  const wishes = useMemo(
    () =>
      index.payload.wishes
        .map((w) => ({ wish: w, place: index.placesById.get(w.placeId) }))
        .filter((w): w is { wish: typeof w.wish; place: AtlasPlace } => Boolean(w.place)),
    [index],
  )

  const open = (placeId: string) => navigate(`/?place=${encodeURIComponent(placeId)}`)

  if (!memories.length) {
    return (
      <>
        <Hero now={now} stats={stats} km={0} />
        <div className="px-4 sm:px-6">
          <InstallNudge />
          <div className="card mt-6 flex flex-col items-center px-6 py-12 text-center">
            <span className="grid h-16 w-16 place-items-center rounded-2xl bg-accent/15 text-accent">
              <IconCompass size={32} />
            </span>
            <h2 className="font-display mt-5 text-2xl font-semibold">Your journal starts here</h2>
            <p className="mt-2 max-w-sm text-sm text-ink-dim">
              Every place you add becomes a memory here — with its photo, your notes and the date you were
              there. Start with one, or bring in a whole spreadsheet at once.
            </p>
            {editable && (
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                <Link to="/?add=1" className="btn btn-primary">
                  <IconPlus size={18} /> Add your first place
                </Link>
                <Link to="/settings" className="btn btn-ghost">
                  <IconTable size={18} /> Import a spreadsheet
                </Link>
              </div>
            )}
          </div>
        </div>
      </>
    )
  }

  return (
    <>
      <Hero now={now} stats={stats} km={index.totalKm} />

      <div className="space-y-10 px-4 sm:px-6">
        <div className="space-y-3">
          <InstallNudge />
          {editable && <ReminderNudge />}
        </div>

        {aroundToday.length > 0 && (
          <section>
            <SectionTitle icon={<IconCalendar size={18} />} title="Around this day" hint="In years gone by" />
            <Rail>
              {aroundToday.map(({ v, diff }) => (
                <MemoryTile
                  key={v.id}
                  visit={v}
                  editable={editable}
                  label={
                    diff === 0
                      ? `${now.getFullYear() - Number(v.visitedOn.slice(0, 4))} ${
                          now.getFullYear() - Number(v.visitedOn.slice(0, 4)) === 1 ? 'year' : 'years'
                        } ago today`
                      : v.visitedOn.slice(0, 4)
                  }
                  onOpen={() => open(v.placeId)}
                />
              ))}
            </Rail>
          </section>
        )}

        {trips.length > 0 && (
          <section>
            <SectionTitle icon={<IconSuitcase size={18} />} title="Trips" link={{ to: '/passport', label: 'Passport' }} />
            <Rail>
              {trips.slice(0, 12).map((t) => (
                <button
                  key={t.trip.id}
                  onClick={() => t.visits[0] && open(t.visits[0].placeId)}
                  className="card card-hover relative w-64 shrink-0 snap-start overflow-hidden p-4 text-left"
                >
                  <span
                    className="absolute inset-x-0 top-0 h-1"
                    style={{ background: t.trip.color ?? 'var(--color-accent)' }}
                  />
                  <span className="block truncate font-semibold">{t.trip.title}</span>
                  <span className="mt-0.5 block text-xs text-ink-faint">
                    {formatVisitRange({ ...t.visits[0]!, endedOn: t.lastOn })}
                  </span>
                  <span className="mt-3 flex flex-wrap gap-1.5">
                    <span className="chip">
                      {t.placeCount} {t.placeCount === 1 ? 'place' : 'places'}
                    </span>
                    {t.days !== null && (
                      <span className="chip">
                        {t.days} {t.days === 1 ? 'day' : 'days'}
                      </span>
                    )}
                    {t.km > 0 && <span className="chip">{formatKm(t.km)}</span>}
                  </span>
                  <span className="mt-3 block text-lg leading-none">
                    {t.countries.slice(0, 8).map((c) => flagEmoji(c)).join(' ')}
                  </span>
                </button>
              ))}
            </Rail>
          </section>
        )}

        {wishes.length > 0 && (
          <section>
            <SectionTitle icon={<IconBookmark size={18} />} title="Wishlist" hint={`${wishes.length} to go`} />
            <div className="flex flex-wrap gap-2">
              {wishes.slice(0, 24).map(({ wish, place }) => (
                <Link
                  key={wish.id}
                  to={`/?wish=${encodeURIComponent(wish.id)}`}
                  className="chip border-violet/30 py-1.5 text-sm text-ink transition-colors hover:bg-violet/10"
                >
                  <span>{flagEmoji(place.countryCode)}</span>
                  {place.name}
                </Link>
              ))}
            </div>
          </section>
        )}

        <MemoryFeed memories={memories} editable={editable} onOpen={open} />
      </div>
    </>
  )
}

/* ------------------------------------------------------------------------ */

function Hero({
  now,
  stats,
  km,
}: {
  now: Date
  stats: { countries: number; cities: number; places: number }
  km: number
}) {
  const pct = (stats.countries / COUNTRIES_IN_WORLD) * 100
  return (
    <header className="mb-6 px-4 pt-6 pb-7 sm:px-6 md:pt-12">
      <p className="eyebrow">
        {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
      </p>
      <h1 className="font-display mt-1.5 text-3xl leading-tight font-semibold sm:text-4xl">
        Your world so far
      </h1>

      <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <HeroStat value={stats.countries} label={stats.countries === 1 ? 'country' : 'countries'} />
        <HeroStat value={stats.cities} label={stats.cities === 1 ? 'city' : 'cities'} />
        <HeroStat value={stats.places} label={stats.places === 1 ? 'place' : 'places'} />
        <HeroStat value={Math.round(km)} label="km travelled" format={(n) => (n ? formatKm(n).replace(/\s?km$/, '') : '0')} />
      </dl>

      <div className="mt-5">
        <div
          className="h-1.5 overflow-hidden rounded-full bg-raise-strong"
          role="progressbar"
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Share of the world's countries visited"
        >
          <div
            className="h-full rounded-full bg-accent"
            style={{ width: `${Math.max(pct, stats.countries ? 1.5 : 0)}%` }}
          />
        </div>
        <p className="mt-1.5 text-xs text-ink-faint">
          {pct.toFixed(1)}% of the world's {COUNTRIES_IN_WORLD} countries
        </p>
      </div>
    </header>
  )
}

/** A number that counts up once, so the hero feels alive without looping. */
function HeroStat({ value, label, format }: { value: number; label: string; format?: (n: number) => string }) {
  const [counted, setCounted] = useState(0)
  const still = value === 0 || prefersReducedMotion()
  const shown = still ? value : counted
  useEffect(() => {
    if (still) return
    let raf = 0
    const start = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 900)
      setCounted(Math.round(value * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, still])
  return (
    <div className="glass rounded-2xl px-3.5 py-3">
      <dd className="font-display text-2xl leading-none font-semibold tabular-nums">
        {format ? format(shown) : shown.toLocaleString()}
      </dd>
      <dt className="mt-1 text-xs text-ink-faint">{label}</dt>
    </div>
  )
}

function ReminderNudge() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    let live = true
    try {
      if (localStorage.getItem('mwd-reminder-nudge') === '1') return
    } catch {
      /* show it */
    }
    void pushStatus().then((s) => live && setShow(s === 'off'))
    return () => {
      live = false
    }
  }, [])
  if (!show) return null
  return (
    <div className="card animate-rise flex items-center gap-3 p-3 pl-4">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gold/15 text-gold">
        <IconBell size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Remember this day, every year</span>
        <span className="block text-xs text-ink-dim">A morning note when a trip has an anniversary</span>
      </span>
      <Link to="/settings" className="btn btn-soft min-h-0 px-3.5 py-2">
        Turn on
      </Link>
      <button
        aria-label="Not now"
        className="icon-btn h-9 w-9"
        onClick={() => {
          try {
            localStorage.setItem('mwd-reminder-nudge', '1')
          } catch {
            /* ignore */
          }
          setShow(false)
        }}
      >
        <IconX size={18} />
      </button>
    </div>
  )
}

/* ------------------------------------------------------------------------ */

function SectionTitle({
  icon,
  title,
  hint,
  link,
}: {
  icon: React.ReactNode
  title: string
  hint?: string
  link?: { to: string; label: string }
}) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <h2 className="flex items-center gap-2">
        <span className="text-accent">{icon}</span>
        <span className="font-display text-xl font-semibold">{title}</span>
        {hint && <span className="text-sm text-ink-faint">· {hint}</span>}
      </h2>
      {link && (
        <Link to={link.to} className="-my-3 flex items-center py-3 text-sm font-medium text-accent">
          {link.label}
          <IconChevronRight size={16} />
        </Link>
      )}
    </div>
  )
}

function Rail({ children }: { children: React.ReactNode }) {
  return (
    <div className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:scroll-px-6 sm:px-6 [&::-webkit-scrollbar]:hidden">
      {children}
    </div>
  )
}

/**
 * Photos for places that have none yet, fetched lazily and cached server-side
 * — the same cascade the passport album uses (Wikimedia, then a static map).
 *
 * Two at a time through one shared queue, and once per place per session, so
 * scrolling a long journal never fires a burst at the free upstream services.
 * Only for the owner: a visitor's request would be refused anyway.
 */
const photoCache = new Map<string, Promise<string | null>>()
const photoQueue: (() => void)[] = []
let photoActive = 0

function pumpPhotos() {
  while (photoActive < 2 && photoQueue.length) {
    photoActive += 1
    photoQueue.shift()!()
  }
}

function resolvePhoto(placeId: string): Promise<string | null> {
  let p = photoCache.get(placeId)
  if (!p) {
    p = new Promise<string | null>((resolve) => {
      photoQueue.push(() => {
        api
          .findPhoto({ placeId })
          .then((r) => resolve(r.photoUrl))
          .catch(() => resolve(null))
          .finally(() => {
            photoActive -= 1
            pumpPhotos()
          })
      })
      pumpPhotos()
    })
    photoCache.set(placeId, p)
  }
  return p
}

function usePlacePhoto(place: AtlasPlace, enabled: boolean): string | null {
  const [found, setFound] = useState<{ placeId: string; url: string } | null>(null)
  // The cache above may still hold the photo you have since removed.
  const removed = place.photoSource === 'none'
  useEffect(() => {
    if (place.photoUrl || removed || !enabled) return
    let live = true
    void resolvePhoto(place.id).then((url) => live && url && setFound({ placeId: place.id, url }))
    return () => {
      live = false
    }
  }, [place.id, place.photoUrl, removed, enabled])
  return place.photoUrl || (!removed && found?.placeId === place.id ? found.url : null)
}

function Photo({ place, editable, className = '' }: { place: AtlasPlace; editable: boolean; className?: string }) {
  const url = usePlacePhoto(place, editable)
  const [failed, setFailed] = useState(false)
  const [triedUrl, setTriedUrl] = useState(url)
  if (triedUrl !== url) {
    setTriedUrl(url)
    setFailed(false)
  }
  if (!url || failed) {
    // A plain cover with the flag, so a place without a photo still says where it
    // was rather than looking like a broken image.
    return (
      <div className={`grid place-items-center bg-slate-veil text-ink-faint ${className}`}>
        {place.countryCode ? <span className="text-4xl">{flagEmoji(place.countryCode)}</span> : <IconPin size={32} />}
      </div>
    )
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  )
}

function MemoryTile({
  visit,
  label,
  editable,
  onOpen,
}: {
  visit: VisitWithPlace
  label: string
  editable: boolean
  onOpen: () => void
}) {
  return (
    <button
      onClick={onOpen}
      className="card card-hover relative h-56 w-48 shrink-0 snap-start overflow-hidden text-left sm:w-56"
    >
      <Photo place={visit.place} editable={editable} className="absolute inset-0 h-full w-full" />
      <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
      <span className="absolute top-3 left-3 rounded-full bg-black/45 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
        {label}
      </span>
      <span className="absolute inset-x-3 bottom-3 text-white">
        <span className="block truncate font-semibold">{visit.place.name}</span>
        <span className="block truncate text-xs text-white/75">
          {flagEmoji(visit.place.countryCode)} {visit.title ?? visit.place.cityName ?? visit.place.countryName}
        </span>
      </span>
    </button>
  )
}

/* ------------------------------------------------------------------------ */

function monthKey(v: VisitWithPlace): string {
  return v.precision === 'year' ? v.visitedOn.slice(0, 4) : v.visitedOn.slice(0, 7)
}

function monthHeading(key: string): string {
  if (key.length === 4) return key
  const [y, m] = key.split('-').map(Number)
  return new Date(y!, m! - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

function MemoryFeed({
  memories,
  editable,
  onOpen,
}: {
  memories: VisitWithPlace[]
  editable: boolean
  onOpen: (placeId: string) => void
}) {
  const [query, setQuery] = useState('')
  const [year, setYear] = useState<string | null>(null)
  const [limit, setLimit] = useState(PAGE)

  const years = useMemo(() => [...new Set(memories.map((v) => v.visitedOn.slice(0, 4)))], [memories])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return memories.filter((v) => {
      if (year && !v.visitedOn.startsWith(year)) return false
      if (!q) return true
      return [v.place.name, v.place.cityName, v.place.countryName, v.title, v.notes, ...v.tags]
        .filter(Boolean)
        .some((s) => s!.toLowerCase().includes(q))
    })
  }, [memories, query, year])

  // A new search or year starts from the first page again.
  const filter = `${year ?? ''}|${query}`
  const [pagedFilter, setPagedFilter] = useState(filter)
  if (pagedFilter !== filter) {
    setPagedFilter(filter)
    setLimit(PAGE)
  }

  const groups = useMemo(() => {
    const out: { key: string; items: VisitWithPlace[] }[] = []
    for (const v of filtered.slice(0, limit)) {
      const key = monthKey(v)
      const last = out[out.length - 1]
      if (last?.key === key) last.items.push(v)
      else out.push({ key, items: [v] })
    }
    return out
  }, [filtered, limit])

  return (
    <section>
      <SectionTitle icon={<IconStar size={18} />} title="Memories" hint={`${memories.length}`} />

      <div className="sticky top-0 z-10 -mx-4 space-y-2.5 bg-void/85 px-4 py-2.5 backdrop-blur-xl sm:-mx-6 sm:px-6">
        <label className="relative block">
          <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-faint">
            <IconSearch size={18} />
          </span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search places, notes, #tags…"
            aria-label="Search memories"
            className="field rounded-2xl py-2.5 pl-11"
          />
        </label>
        {years.length > 1 && (
          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 sm:-mx-6 sm:px-6 [&::-webkit-scrollbar]:hidden">
            <YearChip active={!year} onClick={() => setYear(null)}>
              All years
            </YearChip>
            {years.map((y) => (
              <YearChip key={y} active={year === y} onClick={() => setYear(year === y ? null : y)}>
                {y}
              </YearChip>
            ))}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <p className="py-12 text-center text-sm text-ink-faint">Nothing matches — try another word or year.</p>
      ) : (
        <div className="mt-4 space-y-8">
          {groups.map((g) => (
            <div key={g.key}>
              <h3 className="text-sm font-medium text-ink-dim mb-3">{monthHeading(g.key)}</h3>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {g.items.map((v, i) => (
                  <MemoryCard
                    key={v.id}
                    visit={v}
                    editable={editable}
                    onOpen={() => onOpen(v.placeId)}
                    delay={Math.min(i, 6) * 40}
                  />
                ))}
              </div>
            </div>
          ))}
          {filtered.length > limit && (
            <div className="flex justify-center">
              <button className="btn btn-ghost" onClick={() => setLimit((n) => n + PAGE)}>
                Show more · {filtered.length - limit} left
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

function YearChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
        active ? 'bg-accent text-void' : 'bg-raise text-ink-dim hover:bg-raise-strong'
      }`}
    >
      {children}
    </button>
  )
}

function MemoryCard({
  visit,
  editable,
  onOpen,
  delay,
}: {
  visit: VisitWithPlace
  editable: boolean
  onOpen: () => void
  delay: number
}) {
  const where = [visit.place.cityName !== visit.place.name ? visit.place.cityName : null, visit.place.countryName]
    .filter(Boolean)
    .join(', ')
  return (
    <button
      onClick={onOpen}
      className="card card-hover animate-rise flex flex-col overflow-hidden text-left"
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className="relative aspect-[16/10] overflow-hidden">
        <Photo
          place={visit.place}
          editable={editable}
          className="h-full w-full"
        />
        <span className="absolute top-3 left-3 rounded-full bg-black/45 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
          {formatVisitRange(visit)}
        </span>
        {visit.rating ? (
          <span className="absolute top-3 right-3 flex items-center gap-0.5 rounded-full bg-black/45 px-2 py-1 text-[11px] font-semibold text-white backdrop-blur">
            <IconStar size={12} filled /> {visit.rating}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col p-4 wrap-anywhere">
        <p className="flex items-center gap-1.5 text-xs text-ink-faint">
          <span>{flagEmoji(visit.place.countryCode)}</span>
          <span className="truncate">{where || '—'}</span>
        </p>
        <h4 className="font-display mt-1 text-lg leading-snug font-semibold">{visit.place.name}</h4>
        {visit.title && <p className="mt-0.5 text-sm font-medium text-ink-dim">{visit.title}</p>}
        {visit.notes && <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-ink-dim">{visit.notes}</p>}
        {visit.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {visit.tags.slice(0, 5).map((t) => (
              <span key={t} className="chip">
                #{t}
              </span>
            ))}
          </div>
        )}
      </div>
    </button>
  )
}

function JournalSkeleton() {
  return (
    <div className="space-y-6 px-4 pt-8 sm:px-6" role="status" aria-label="Loading your journal">
      <div className="skeleton h-4 w-40 rounded" />
      <div className="skeleton h-20 w-72 rounded-xl" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-16 rounded-2xl" />
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton h-64 rounded-2xl" />
        ))}
      </div>
    </div>
  )
}

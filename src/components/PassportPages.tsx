import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { AtlasIndex, VisitWithPlace } from '@/lib/atlas'
import { formatVisitDate, formatVisitRange } from '@/lib/atlas'
import { flagEmoji } from '@/lib/geo'
import { api } from '@/lib/api'
import {
  IconChevronLeft,
  IconChevronRight,
  IconPin,
  IconSpinner,
  IconStar,
  IconSuitcase,
} from '@/components/icons'

type Grouping = 'all' | 'year' | 'trip'

interface PassportPagesProps {
  index: AtlasIndex
}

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
 * The passport, one page at a time.
 *
 * The statistics above this answer "how much have I travelled". This answers the
 * other question — "what was it like" — and needs the opposite treatment: one
 * place filling the screen, its photo doing the talking, everything else pushed
 * to the edges. Hence the layout borrowed from a photo feed: date and trip along
 * the top, the place and its tags along the bottom, and nothing in the middle
 * competing with the picture.
 *
 * Paging is deliberate rather than a scrolling grid. A grid invites you to skim;
 * a page at a time is how you actually look at a photo album, and it is the only
 * layout in which a single memory gets the whole frame.
 */
export default function PassportPages({ index }: PassportPagesProps) {
  const [grouping, setGrouping] = useState<Grouping>('all')
  /** Which year or trip is selected, when grouping by one of them. */
  const [bucket, setBucket] = useState<string>('')
  const [at, setAt] = useState(0)

  /**
   * Photos resolved during this session, by place id.
   *
   * A place's photo is only on its row once something has asked for it, so an
   * album of newly-imported places showed a flag for some pages and a photograph
   * for others depending purely on which ones you had happened to open before.
   * Paging now resolves what it needs and remembers it, so a page you have
   * already seen never flickers back to the fallback — and because the server
   * writes the URL to the place row as it resolves, the next reload has it
   * without asking again.
   *
   * A Map in state rather than a ref: the render has to react to it arriving.
   */
  const [photos, setPhotos] = useState<Map<string, string | null>>(new Map())
  /** Guards against two pages requesting the same place at once. */
  const inFlight = useRef(new Set<string>())

  /** Newest first: the page you most want to see is the one you just added. */
  const newestFirst = useMemo(() => [...index.chronological].reverse(), [index.chronological])

  const buckets = useMemo(() => {
    if (grouping === 'year') {
      return [...index.years].reverse().map((y) => ({ key: String(y), label: String(y) }))
    }
    if (grouping === 'trip') {
      return [...index.visitsByTrip.entries()]
        .filter(([tripId]) => tripId !== '')
        .map(([tripId]) => ({
          key: tripId,
          label: index.tripsById.get(tripId)?.title ?? 'Untitled trip',
        }))
        .reverse()
    }
    return []
  }, [grouping, index])

  const pages = useMemo(() => {
    if (grouping === 'year' && bucket) {
      return newestFirst.filter((v) => v.visitedOn.startsWith(bucket))
    }
    if (grouping === 'trip' && bucket) {
      return newestFirst.filter((v) => v.tripId === bucket)
    }
    return newestFirst
  }, [grouping, bucket, newestFirst])

  // Changing the filter must not leave the cursor past the end of the new set.
  const filter = `${grouping}|${bucket}`
  const [pagedFilter, setPagedFilter] = useState(filter)
  if (pagedFilter !== filter) {
    setPagedFilter(filter)
    setAt(0)
  }

  // Arrow keys page through, which is what you reach for on a laptop.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      // Never steal arrows from a field the user is typing in.
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (e.key === 'ArrowRight') setAt((i) => Math.min(i + 1, pages.length - 1))
      if (e.key === 'ArrowLeft') setAt((i) => Math.max(i - 1, 0))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pages.length])

  /**
   * Resolves the current page's photo, and the next one's.
   *
   * Prefetching one ahead is what makes paging feel instant instead of showing a
   * flag for a beat every time. It is one extra request per page turn, and the
   * server caches the answer on the place row forever.
   */
  useEffect(() => {
    const wanted = [pages[at], pages[at + 1]]
      .filter((v): v is VisitWithPlace => Boolean(v))
      .map((v) => v.place)
      .filter((p) => !p.photoUrl && !photos.has(p.id) && !inFlight.current.has(p.id))

    for (const place of wanted) {
      inFlight.current.add(place.id)
      api
        .findPhoto({ placeId: place.id })
        .then((result) => {
          // null is cached too: a place with no findable photo must not be asked
          // about again every time you page past it.
          setPhotos((prev) => new Map(prev).set(place.id, result.photoUrl))
        })
        .catch(() => {
          setPhotos((prev) => new Map(prev).set(place.id, null))
        })
        .finally(() => inFlight.current.delete(place.id))
    }
    // No cancelling on cleanup: this re-runs when the first of the two photos
    // lands, and dropping the other left its page on the spinner. Results are
    // keyed by place, so a late one is never wrong.
  }, [pages, at, photos])

  function choose(next: Grouping) {
    setGrouping(next)
    // Default to the most recent year or trip rather than an empty selection.
    if (next === 'all') setBucket('')
    else if (next === 'year') setBucket(String([...index.years].reverse()[0] ?? ''))
    else {
      const first = [...index.visitsByTrip.keys()].filter(Boolean).reverse()[0]
      setBucket(first ?? '')
    }
  }

  if (!newestFirst.length) return null

  const page = pages[Math.min(at, Math.max(pages.length - 1, 0))]

  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-ink-dim">Page by page</h2>
        {pages.length > 0 && (
          <p className="text-xs text-ink-faint">
            {Math.min(at + 1, pages.length)} of {pages.length}
          </p>
        )}
      </div>

      {/* --- how to slice it --- */}
      <div className="mb-2 flex gap-1.5">
        {(
          [
            ['all', 'Everything'],
            ['year', 'By year'],
            ['trip', 'By trip'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            onClick={() => choose(value)}
            aria-pressed={grouping === value}
            disabled={value === 'trip' && index.visitsByTrip.size <= 1}
            className={`flex-1 rounded-lg py-2 text-xs font-medium transition-colors disabled:opacity-40 ${
              grouping === value ? 'bg-accent/20 text-ink' : 'bg-slate-veil/60 text-ink-faint'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {buckets.length > 0 && (
        <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1">
          {buckets.map((b) => (
            <button
              key={b.key}
              onClick={() => setBucket(b.key)}
              aria-pressed={bucket === b.key}
              className={`shrink-0 rounded-full px-3 py-1.5 text-sm whitespace-nowrap transition-colors ${
                bucket === b.key
                  ? 'bg-accent text-void'
                  : 'bg-slate-veil/60 text-ink-dim active:bg-slate-veil'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
      )}

      {page ? (
        <PassportPage
          visit={page}
          photoUrl={page.place.photoUrl ?? photos.get(page.place.id) ?? null}
          resolving={!page.place.photoUrl && !photos.has(page.place.id)}
          tripTitle={page.tripId ? (index.tripsById.get(page.tripId)?.title ?? null) : null}
          canPrev={at > 0}
          canNext={at < pages.length - 1}
          onPrev={() => setAt((i) => Math.max(i - 1, 0))}
          onNext={() => setAt((i) => Math.min(i + 1, pages.length - 1))}
        />
      ) : (
        <p className="rounded-2xl bg-slate-veil/60 p-6 text-center text-sm text-ink-faint">
          Nothing recorded in that {grouping === 'trip' ? 'trip' : 'year'} yet.
        </p>
      )}
    </section>
  )
}

/**
 * One page.
 *
 * The photo is the page; the text sits in gradient scrims over it rather than
 * beside it, so the picture keeps the full width on a phone. Both scrims are
 * painted whatever the theme, because they exist to make white text readable on
 * an unknown photograph — not to match the app's chrome.
 */
function PassportPage({
  visit,
  photoUrl,
  resolving,
  tripTitle,
  canPrev,
  canNext,
  onPrev,
  onNext,
}: {
  visit: VisitWithPlace
  /** Either from the place row or resolved by the album. */
  photoUrl: string | null
  /** True while the lookup is still out, so the fallback can say so. */
  resolving: boolean
  tripTitle: string | null
  canPrev: boolean
  canNext: boolean
  onPrev: () => void
  onNext: () => void
}) {
  const [failed, setFailed] = useState(false)
  const place = visit.place
  const [, month, day] = visit.visitedOn.split('-')
  const year = visit.visitedOn.slice(0, 4)

  // Reset the broken-image state when paging to a different photo.
  const [triedUrl, setTriedUrl] = useState(photoUrl)
  if (triedUrl !== photoUrl) {
    setTriedUrl(photoUrl)
    setFailed(false)
  }

  return (
    <div className="relative overflow-hidden rounded-2xl bg-slate-veil">
      <div className="relative aspect-[4/5] w-full sm:aspect-[16/10]">
        {photoUrl && !failed ? (
          <img
            src={photoUrl}
            alt={place.name}
            className="h-full w-full object-cover"
            loading="lazy"
            onError={() => setFailed(true)}
          />
        ) : (
          /* No photo yet: the flag at scale, which still says where you were.
             The ground is a fixed dark blue in both themes rather than a themed
             surface — the scrims above and below are white-on-dark by necessity
             (they have to work over an unknown photograph), so a pale light-mode
             fallback left the date and the place name invisible. */
          <div className="grid h-full w-full place-items-center bg-[#16233f]">
            <span className="text-7xl opacity-80">{flagEmoji(place.countryCode)}</span>
            {resolving && (
              <span className="absolute bottom-1/3 text-white/60">
                <IconSpinner size={22} />
              </span>
            )}
          </div>
        )}

        {/* --- top scrim: when --- */}
        <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent p-4 pb-10">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-3xl leading-none font-semibold text-white">
                {visit.precision === 'year' ? year : Number(day)}
              </p>
              <p className="mt-0.5 text-sm text-white/75">
                {visit.precision === 'year'
                  ? 'sometime that year'
                  : `${MONTHS[Number(month) - 1] ?? month}${visit.precision === 'day' ? '' : ''} ${year}`}
              </p>
            </div>
            {tripTitle && (
              <p className="flex max-w-[55%] items-center gap-1.5 rounded-full bg-black/40 px-2.5 py-1 text-xs text-white/90 backdrop-blur">
                <IconSuitcase size={14} />
                <span className="truncate">{tripTitle}</span>
              </p>
            )}
          </div>
        </div>

        {/* --- bottom scrim: where, and what it was --- */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-4 pt-16">
          {visit.rating ? (
            <span
              className="mb-1.5 flex gap-0.5 text-gold"
              role="img"
              aria-label={`Rated ${visit.rating} out of 5`}
            >
              {Array.from({ length: visit.rating }, (_, i) => (
                <IconStar key={i} size={15} filled />
              ))}
            </span>
          ) : null}

          <Link
            to={`/?place=${place.id}`}
            className="text-xl leading-tight font-semibold text-white underline-offset-4 hover:underline"
          >
            {place.name}
          </Link>

          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-white/80">
            <IconPin size={14} />
            <span className="truncate">
              {[place.cityName, place.countryName].filter(Boolean).join(', ') || 'Somewhere'}
            </span>
            <span>{flagEmoji(place.countryCode)}</span>
          </p>

          {visit.title && <p className="mt-1.5 text-sm text-white/90">{visit.title}</p>}
          {visit.notes && (
            <p className="mt-1 line-clamp-3 text-sm leading-relaxed text-white/70">
              {visit.notes}
            </p>
          )}

          {visit.tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {visit.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] text-white/90 backdrop-blur"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* --- paging ---
            Vertically centred over the photo and translucent, so they are
            reachable with a thumb on either edge without hiding the picture. */}
        <button
          onClick={onPrev}
          disabled={!canPrev}
          aria-label="Previous place"
          className="absolute top-1/2 left-2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition-opacity disabled:opacity-0"
        >
          <IconChevronLeft size={24} />
        </button>
        <button
          onClick={onNext}
          disabled={!canNext}
          aria-label="Next place"
          className="absolute top-1/2 right-2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition-opacity disabled:opacity-0"
        >
          <IconChevronRight size={24} />
        </button>
      </div>

      {/* A multi-day stay's full range lives below the photo rather than in the
          scrim, where the second date would have crowded the big day number. */}
      <p className="px-4 py-2.5 text-xs text-ink-faint">
        {visit.endedOn && visit.endedOn !== visit.visitedOn
          ? formatVisitRange(visit)
          : formatVisitDate(visit.visitedOn, visit.precision)}
      </p>
    </div>
  )
}

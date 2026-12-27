import { useEffect, useMemo, useRef, useState } from 'react'
import type { AtlasPlace, GeocodeResult } from '@shared/types'
import type { AtlasIndex } from '@/lib/atlas'
import { formatVisitDate } from '@/lib/atlas'
import { searchDiary } from '@/lib/search'
import { flagEmoji } from '@/lib/geo'
import { api } from '@/lib/api'
import {
  IconBookmark,
  IconPin,
  IconPlus,
  IconSearch,
  IconSpinner,
  IconX,
} from '@/components/icons'

interface PlaceSearchProps {
  index: AtlasIndex
  /** Countries already in the diary; the server uses them to break ranking ties. */
  preferredCountries?: string[]
  onClose: () => void
  /** Somewhere already in the diary: fly there and open it. */
  onPickExisting: (place: AtlasPlace) => void
  /** Somewhere new: open the add form with the location filled in. */
  onPickNew: (hit: GeocodeResult) => void
  /** Text to start with — something shared into the app from Maps, say. */
  initialQuery?: string
}

/** One flat list of both kinds of result, so one cursor can walk all of it. */
type Row =
  | { kind: 'diary'; place: AtlasPlace; reason: string; visitCount: number }
  | { kind: 'new'; hit: GeocodeResult }

/**
 * Search.
 *
 * Two questions get asked of a travel diary and they deserve one box: "where is
 * that place I already saved" and "let me add somewhere". Splitting them into two
 * separate features would mean knowing which one you wanted before you started
 * typing, when in practice the answer is often "whichever exists".
 *
 * Your own places resolve instantly and locally and come first, because they are
 * a certainty; the geocoder is debounced underneath and offers to create. If a
 * place is already in the diary you see it as a memory rather than being offered
 * a duplicate.
 */
export default function PlaceSearch({
  index,
  preferredCountries,
  onClose,
  onPickExisting,
  onPickNew,
  initialQuery = '',
}: PlaceSearchProps) {
  const [query, setQuery] = useState(initialQuery)
  const [remote, setRemote] = useState<GeocodeResult[]>([])
  const [searching, setSearching] = useState(initialQuery.trim().length >= 2)
  const [cursor, setCursor] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)

  const diary = useMemo(() => searchDiary(index, query), [index, query])

  /** Coordinates already in the diary, rounded the way the server rounds them. */
  const known = useMemo(
    () =>
      new Set(
        index.payload.places.map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`),
      ),
    [index],
  )

  /** The spinner starts with the keystroke; the effect below only does the fetching. */
  function changeQuery(next: string) {
    setQuery(next)
    const searchable = next.trim().length >= 2
    setSearching(searchable)
    if (!searchable) setRemote([])
  }

  // Debounced geocoder search, aborted on every keystroke.
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return

    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api
        .geocode(q, controller.signal, preferredCountries)
        .then((r) => {
          if (controller.signal.aborted) return
          // Anything already saved is shown as a memory above, not offered again.
          setRemote(r.results.filter((h) => !known.has(`${h.lat.toFixed(4)},${h.lng.toFixed(4)}`)))
        })
        .catch(() => {
          // An abort is not a failure; without this guard a cancelled search
          // clears the results of the one that replaced it.
          if (!controller.signal.aborted) setRemote([])
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false)
        })
    }, 320)

    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [query, known, preferredCountries])

  const rows: Row[] = useMemo(
    () => [
      ...diary.map(
        (m): Row => ({
          kind: 'diary',
          place: m.place,
          reason: m.reason,
          visitCount: m.visitCount,
        }),
      ),
      ...remote.map((hit): Row => ({ kind: 'new', hit })),
    ],
    [diary, remote],
  )

  // A shrinking list must not leave the cursor pointing past the end.
  const lastRow = Math.max(rows.length - 1, 0)
  if (cursor > lastRow) setCursor(lastRow)

  function choose(row: Row) {
    if (row.kind === 'diary') onPickExisting(row.place)
    else onPickNew(row.hit)
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') return onClose()
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor((c) => Math.min(c + 1, lastRow))
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor((c) => Math.max(c - 1, 0))
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const row = rows[cursor]
      if (row) choose(row)
    }
  }

  // Keep the highlighted row in view when arrowing through a long list.
  useEffect(() => {
    listRef.current?.children[cursor]?.scrollIntoView({ block: 'nearest' })
  }, [cursor])

  const typed = query.trim().length > 0
  const nothing = typed && !searching && rows.length === 0

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-void/70 backdrop-blur-sm">
      {/* Anywhere outside the panel closes it. */}
      <button aria-label="Close search" onClick={onClose} className="absolute inset-0 cursor-default" />

      <div className="surface relative mt-0 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-b-3xl pt-safe md:mt-16 md:max-w-xl md:rounded-2xl">
        <div className="flex shrink-0 items-center gap-2 border-b border-line-soft px-3 py-2.5">
          <span className="shrink-0 text-ink-faint">
            <IconSearch size={22} />
          </span>
          <input
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            onKeyDown={onKeyDown}
            autoFocus
            enterKeyHint="search"
            placeholder="Search your places, or somewhere new"
            aria-label="Search places"
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-ink-faint"
          />
          {searching && (
            <span className="shrink-0 text-ink-faint">
              <IconSpinner size={18} />
            </span>
          )}
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink-dim active:bg-raise"
          >
            <IconX size={20} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-safe">
          {!typed && (
            <p className="px-4 py-6 text-center text-sm leading-relaxed text-ink-faint">
              Type a place, a city, a country — or a tag, a title, anything in your notes.
              <br />
              Somewhere you have not been yet can be added from here too.
            </p>
          )}

          {nothing && (
            <p className="px-4 py-6 text-center text-sm text-ink-faint">
              Nothing found for “{query.trim()}”.
            </p>
          )}

          <ul ref={listRef}>
            {rows.map((row, i) => {
              const highlighted = i === cursor
              if (row.kind === 'diary') {
                const visits = index.visitsByPlace.get(row.place.id) ?? []
                const latest = [...visits].sort((a, b) =>
                  b.visitedOn.localeCompare(a.visitedOn),
                )[0]
                const wished = index.wishByPlace.has(row.place.id)
                return (
                  <li key={`d-${row.place.id}`}>
                    {/* Inside the row, like the one below: the list's children have
                        to match `rows` one to one for the scroll-into-view above. */}
                    {i === 0 && <GroupHeading>In your diary</GroupHeading>}
                    <button
                      onClick={() => choose(row)}
                      onMouseEnter={() => setCursor(i)}
                      className={`flex w-full items-center gap-3 px-4 py-2.5 text-left ${
                        highlighted ? 'bg-accent/10' : ''
                      }`}
                    >
                      {row.place.photoUrl ? (
                        <img
                          src={row.place.photoUrl}
                          alt=""
                          className="h-11 w-11 shrink-0 rounded-lg object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-slate-veil text-gold">
                          {wished ? <IconBookmark size={20} /> : <IconPin size={20} />}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{row.place.name}</span>
                        <span className="block truncate text-sm text-ink-faint">
                          {row.reason}
                          {latest
                            ? ` · ${formatVisitDate(latest.visitedOn, latest.precision)}`
                            : ''}
                          {row.visitCount > 1 ? ` · ${row.visitCount} visits` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 text-lg">{flagEmoji(row.place.countryCode)}</span>
                    </button>
                  </li>
                )
              }

              // The first remote result gets the heading above it.
              const firstNew = rows.findIndex((r) => r.kind === 'new') === i
              return (
                <li key={`n-${row.hit.osmId ?? i}-${row.hit.lat}`}>
                  {firstNew && <GroupHeading>Add somewhere new</GroupHeading>}
                  <button
                    onClick={() => choose(row)}
                    onMouseEnter={() => setCursor(i)}
                    className={`flex w-full items-center gap-3 px-4 py-2.5 text-left ${
                      highlighted ? 'bg-accent/10' : ''
                    }`}
                  >
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent">
                      <IconPlus size={20} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{row.hit.name}</span>
                      <span className="block truncate text-sm text-ink-faint">
                        {row.hit.label}
                      </span>
                    </span>
                    <span className="shrink-0 text-lg">{flagEmoji(row.hit.countryCode)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>

        <p className="hidden shrink-0 border-t border-line-soft px-4 py-2 text-[11px] text-ink-faint md:block">
          ↑ ↓ to move · Enter to open · Esc to close
        </p>
      </div>
    </div>
  )
}

function GroupHeading({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-4 pt-3 pb-1 text-[11px] text-ink-faint">{children}</p>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import type { AtlasPlace, AtlasTrip, AtlasVisit, DatePrecision, GeocodeResult, VisitInput } from '@shared/types'
import { ApiError, api } from '@/lib/api'

export interface PlaceFormInitial {
  /** Editing an existing entry. */
  visit?: AtlasVisit
  place?: AtlasPlace
  /** Creating from a pin dropped on the map. */
  coordinate?: { lng: number; lat: number }
}

interface PlaceFormProps {
  initial: PlaceFormInitial
  trips: AtlasTrip[]
  onClose: () => void
  onSaved: () => void
}

interface Chosen {
  name: string
  label: string
  lat: number
  lng: number
  countryCode: string | null
  countryName: string | null
  cityName: string | null
  osmId: string | null
  existingId?: string
}

const PRECISIONS: { value: DatePrecision; label: string; hint: string }[] = [
  { value: 'day', label: 'Exact day', hint: '13/01/2026' },
  { value: 'month', label: 'Month', hint: 'Jan 2026' },
  { value: 'year', label: 'Year only', hint: '2026' },
]

/**
 * Add or edit a diary entry.
 *
 * Two ways to set a location, because they suit different moments: search by
 * name when you know what the place is called, or drop a pin when you only
 * remember roughly where it was.
 */
export default function PlaceForm({ initial, trips, onClose, onSaved }: PlaceFormProps) {
  const editing = Boolean(initial.visit)

  const [chosen, setChosen] = useState<Chosen | null>(
    initial.place
      ? {
          name: initial.place.name,
          label: [initial.place.name, initial.place.cityName, initial.place.countryName]
            .filter(Boolean)
            .join(', '),
          lat: initial.place.lat,
          lng: initial.place.lng,
          countryCode: initial.place.countryCode,
          countryName: initial.place.countryName,
          cityName: initial.place.cityName,
          osmId: null,
          existingId: initial.place.id,
        }
      : null,
  )

  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GeocodeResult[]>([])
  const [searching, setSearching] = useState(false)

  const [visitedOn, setVisitedOn] = useState(initial.visit?.visitedOn ?? today())
  const [endedOn, setEndedOn] = useState(initial.visit?.endedOn ?? '')
  const [precision, setPrecision] = useState<DatePrecision>(initial.visit?.precision ?? 'day')
  const [title, setTitle] = useState(initial.visit?.title ?? '')
  const [notes, setNotes] = useState(initial.visit?.notes ?? '')
  const [rating, setRating] = useState(initial.visit?.rating ?? 0)
  const [tagText, setTagText] = useState((initial.visit?.tags ?? []).join(', '))
  const [tripId, setTripId] = useState(initial.visit?.tripId ?? '')
  const [photoUrl, setPhotoUrl] = useState(initial.place?.photoUrl ?? '')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [findingPhoto, setFindingPhoto] = useState(false)

  // A dropped pin has coordinates but no name — resolve one so the entry is
  // not just a pair of numbers.
  useEffect(() => {
    if (!initial.coordinate || chosen) return
    const { lat, lng } = initial.coordinate
    const controller = new AbortController()

    setChosen({
      name: 'Dropped pin',
      label: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      lat,
      lng,
      countryCode: null,
      countryName: null,
      cityName: null,
      osmId: null,
    })

    api
      .reverseGeocode(lat, lng, controller.signal)
      .then(({ results: found }) => {
        const hit = found[0]
        if (!hit) return
        // Keep the tapped coordinate, not the geocoder's — you pointed at a
        // specific spot and the nearest named feature may be a block away.
        setChosen({ ...hit, lat, lng, existingId: undefined })
      })
      .catch(() => {})

    return () => controller.abort()
  }, [initial.coordinate, chosen])

  // Debounced place search.
  const timerRef = useRef<number | undefined>(undefined)
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setResults([])
      setSearching(false)
      return
    }

    const controller = new AbortController()
    setSearching(true)
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      api
        .geocode(q, controller.signal)
        .then((r) => setResults(r.results))
        .catch(() => setResults([]))
        .finally(() => setSearching(false))
    }, 320)

    return () => {
      controller.abort()
      window.clearTimeout(timerRef.current)
    }
  }, [query])

  const tags = useMemo(
    () =>
      tagText
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
    [tagText],
  )

  async function findPhoto() {
    if (!chosen || findingPhoto) return
    setFindingPhoto(true)
    try {
      const result = await api.findPhoto(
        chosen.existingId
          ? { placeId: chosen.existingId, refresh: true }
          : { name: chosen.name, lat: chosen.lat, lng: chosen.lng },
      )
      if (result.photoUrl) setPhotoUrl(result.photoUrl)
    } catch {
      setError('Could not find a photo for that place.')
    } finally {
      setFindingPhoto(false)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!chosen) {
      setError('Pick a place first.')
      return
    }
    if (saving) return

    setSaving(true)
    setError(null)

    const payload: VisitInput = {
      place: {
        id: chosen.existingId,
        name: chosen.name,
        kind: 'spot',
        lat: chosen.lat,
        lng: chosen.lng,
        countryCode: chosen.countryCode,
        countryName: chosen.countryName,
        cityName: chosen.cityName,
        osmId: chosen.osmId,
        photoUrl: photoUrl.trim() || null,
      },
      visitedOn: normaliseDate(visitedOn, precision),
      endedOn: endedOn || null,
      precision,
      title: title.trim() || null,
      notes: notes.trim() || null,
      rating: rating || null,
      tags,
      tripId: tripId || null,
    }

    try {
      if (initial.visit) await api.updateVisit(initial.visit.id, payload)
      else await api.createVisit(payload)
      onSaved()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save that entry.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-void/70 backdrop-blur-sm md:items-center">
      <form
        onSubmit={submit}
        className="surface flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl md:max-w-lg md:rounded-2xl"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-white/5 px-4 py-3">
          <button type="button" onClick={onClose} className="tap-target -ml-2 px-2 text-ink-dim">
            Cancel
          </button>
          <h2 className="font-semibold">{editing ? 'Edit entry' : 'Add a place'}</h2>
          <button
            type="submit"
            disabled={saving || !chosen}
            className="tap-target -mr-2 px-2 font-medium text-accent disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 pb-safe">
          {/* --- where --- */}
          <section>
            <label className="mb-1.5 block text-xs tracking-wide text-ink-faint uppercase">
              Where
            </label>

            {chosen ? (
              <div className="flex items-start gap-3 rounded-xl bg-void/50 p-3">
                <span className="text-lg">📍</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{chosen.name}</p>
                  <p className="truncate text-sm text-ink-faint">{chosen.label}</p>
                  <p className="mt-0.5 text-[11px] text-ink-faint">
                    {chosen.lat.toFixed(4)}, {chosen.lng.toFixed(4)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setChosen(null)
                    setQuery('')
                  }}
                  className="text-sm text-ink-dim"
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search a place, or long-press the map"
                  autoFocus
                  className="w-full rounded-xl border border-white/10 bg-void/50 px-3.5 py-3 outline-none focus:border-accent"
                />
                {searching && <p className="mt-2 text-sm text-ink-faint">Searching…</p>}
                {results.length > 0 && (
                  <ul className="mt-2 max-h-60 overflow-y-auto rounded-xl bg-void/50">
                    {results.map((r, i) => (
                      <li key={`${r.osmId ?? i}-${r.lat}`}>
                        <button
                          type="button"
                          onClick={() => {
                            setChosen({ ...r })
                            setResults([])
                            setQuery('')
                          }}
                          className="w-full px-3.5 py-2.5 text-left active:bg-white/5"
                        >
                          <span className="block truncate font-medium">{r.name}</span>
                          <span className="block truncate text-sm text-ink-faint">{r.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>

          {/* --- when --- */}
          <section>
            <label className="mb-1.5 block text-xs tracking-wide text-ink-faint uppercase">
              When
            </label>
            <input
              type="date"
              value={visitedOn}
              onChange={(e) => setVisitedOn(e.target.value)}
              required
              className="w-full rounded-xl border border-white/10 bg-void/50 px-3.5 py-3 outline-none focus:border-accent"
            />

            {/* Memory fades: an entry from childhood should be allowed to say
                "1998" rather than inventing a day you do not actually recall. */}
            <div className="mt-2 flex gap-1.5">
              {PRECISIONS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setPrecision(p.value)}
                  className={`flex-1 rounded-lg px-2 py-2 text-xs transition-colors ${
                    precision === p.value
                      ? 'bg-accent/20 text-accent'
                      : 'bg-void/50 text-ink-faint active:bg-white/5'
                  }`}
                >
                  <span className="block font-medium">{p.label}</span>
                  <span className="block opacity-70">{p.hint}</span>
                </button>
              ))}
            </div>

            <details className="mt-2">
              <summary className="cursor-pointer text-sm text-ink-faint">
                Stayed more than a day?
              </summary>
              <input
                type="date"
                value={endedOn}
                min={visitedOn}
                onChange={(e) => setEndedOn(e.target.value)}
                className="mt-2 w-full rounded-xl border border-white/10 bg-void/50 px-3.5 py-3 outline-none focus:border-accent"
              />
            </details>
          </section>

          {/* --- what --- */}
          <section className="space-y-3">
            <label className="block text-xs tracking-wide text-ink-faint uppercase">Memory</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="A short title"
              className="w-full rounded-xl border border-white/10 bg-void/50 px-3.5 py-3 outline-none focus:border-accent"
            />
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="What do you want to remember about this?"
              rows={4}
              className="w-full resize-none rounded-xl border border-white/10 bg-void/50 px-3.5 py-3 outline-none focus:border-accent"
            />

            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(rating === n ? 0 : n)}
                  aria-label={`Rate ${n} out of 5`}
                  className={`tap-target text-xl ${n <= rating ? 'text-gold' : 'text-ink-faint/40'}`}
                >
                  ★
                </button>
              ))}
            </div>

            <input
              value={tagText}
              onChange={(e) => setTagText(e.target.value)}
              placeholder="Tags, comma separated"
              className="w-full rounded-xl border border-white/10 bg-void/50 px-3.5 py-3 outline-none focus:border-accent"
            />

            {trips.length > 0 && (
              <select
                value={tripId}
                onChange={(e) => setTripId(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-void/50 px-3.5 py-3 outline-none focus:border-accent"
              >
                <option value="">No trip</option>
                {trips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            )}
          </section>

          {/* --- photo --- */}
          <section>
            <label className="mb-1.5 block text-xs tracking-wide text-ink-faint uppercase">
              Photo
            </label>
            <div className="flex gap-2">
              <input
                value={photoUrl}
                onChange={(e) => setPhotoUrl(e.target.value)}
                placeholder="https://… or /photos/mine.jpg"
                inputMode="url"
                className="min-w-0 flex-1 rounded-xl border border-white/10 bg-void/50 px-3.5 py-3 outline-none focus:border-accent"
              />
              <button
                type="button"
                onClick={findPhoto}
                disabled={!chosen || findingPhoto}
                className="tap-target shrink-0 rounded-xl bg-accent/15 px-3 text-sm text-accent disabled:opacity-40"
              >
                {findingPhoto ? '…' : 'Find one'}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-faint">
              Only the link is stored, never the image — so photos cost no storage. Leave it blank
              and one is found for you from Wikimedia.
            </p>
            {photoUrl && (
              <img
                src={photoUrl}
                alt=""
                className="mt-2 h-28 w-full rounded-xl object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            )}
          </section>

          {error && (
            <p role="alert" className="text-sm text-rose">
              {error}
            </p>
          )}
        </div>
      </form>
    </div>
  )
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * Snaps the stored date to the start of the recorded precision, so a 'year'
 * entry is always yyyy-01-01 and never carries a day it does not mean.
 */
function normaliseDate(date: string, precision: DatePrecision): string {
  const [y, m] = date.split('-')
  if (precision === 'year') return `${y}-01-01`
  if (precision === 'month') return `${y}-${m}-01`
  return date
}

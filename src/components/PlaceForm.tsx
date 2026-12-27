import { useEffect, useMemo, useRef, useState } from 'react'
import type { AtlasPlace, AtlasTrip, AtlasVisit, DatePrecision, GeocodeResult, VisitInput } from '@shared/types'
import { latest } from '@/lib/latest'
import { ApiError, api } from '@/lib/api'
import { suggestTags } from '@/lib/tags'
import { tagsFromOsm } from '@/lib/osmTags'
import { IconPin, IconPlus, IconSearch, IconSpinner, IconStar } from '@/components/icons'

export interface PlaceFormInitial {
  /** Editing an existing entry. */
  visit?: AtlasVisit
  place?: AtlasPlace
  /** Creating from a pin dropped on the map. */
  coordinate?: { lng: number; lat: number }
  /**
   * Creating from a geocoder hit — the search bar's "add somewhere new".
   *
   * Distinct from `place` because that carries an id and means "a place already
   * in the diary"; this one has no row yet, so `upsertPlace` must be allowed to
   * create it rather than being handed an id that does not exist.
   */
  geocoded?: GeocodeResult
}

interface PlaceFormProps {
  initial: PlaceFormInitial
  trips: AtlasTrip[]
  /** Tags already used elsewhere in the diary, offered as one-tap chips. */
  knownTags?: string[]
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
  /** OSM's classification, used to propose tags. */
  osmKey?: string | null
  osmValue?: string | null
  existingId?: string
}

const PRECISIONS: { value: DatePrecision; label: string; hint: string }[] = [
  { value: 'day', label: 'Exact day', hint: '13/01/2026' },
  { value: 'month', label: 'Month', hint: 'Jan 2026' },
  { value: 'year', label: 'Year only', hint: '2026' },
]

/** Nobody's diary starts before photography did, and the picker gets unusable. */
const EARLIEST_YEAR = 1900

/**
 * Add or edit a diary entry.
 *
 * Two ways to set a location, because they suit different moments: search by
 * name when you know what the place is called, or drop a pin when you only
 * remember roughly where it was.
 */
export default function PlaceForm({
  initial,
  trips,
  knownTags = [],
  onClose,
  onSaved,
}: PlaceFormProps) {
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
      : // A geocoder hit is already exactly the shape of `Chosen`, minus the id it
        // does not have yet.
        (initial.geocoded ?? null),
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
  const [tagText, setTagText] = useState(
    // A place picked in the search bar arrives already chosen, so its tags are
    // proposed here; one picked in this form goes through `choose` below.
    () => (initial.visit?.tags ?? (initial.geocoded ? proposedTags(initial.geocoded) : [])).join(', '),
  )
  const [tripId, setTripId] = useState(initial.visit?.tripId ?? '')
  const [photoUrl, setPhotoUrl] = useState(initial.place?.photoUrl ?? '')

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The place an automatic photo lookup is out for, and whether you asked for one. */
  const [lookingFor, setLookingFor] = useState(chosen && !photoUrl.trim() ? chosen.label : null)
  const [refinding, setRefinding] = useState(false)
  const findingPhoto = refinding || (lookingFor !== null && lookingFor === chosen?.label)

  /** Candidates for a long-pressed coordinate. */
  const [nearby, setNearby] = useState<GeocodeResult[]>([])
  const [nearbyState, setNearbyState] = useState<'idle' | 'loading' | 'ready' | 'empty'>(
    initial.coordinate && !chosen ? 'loading' : 'idle',
  )

  /**
   * Whether this is a memory or an intention.
   *
   * The two share everything that matters — the search, the nearby picker, the
   * photo lookup — and differ only in whether a date is involved. Making them one
   * form rather than two means "want to go" is one tap away from the place you
   * just looked up, instead of a separate flow you have to remember exists.
   */
  const [mode, setMode] = useState<'visit' | 'wish'>('visit')

  /** Creating a trip inline, so ten places can be filed under one journey. */
  const [newTripTitle, setNewTripTitle] = useState('')
  const [creatingTrip, setCreatingTrip] = useState(false)
  const [localTrips, setLocalTrips] = useState<AtlasTrip[]>([])

  // The photo that came with the place rather than from you, so choosing a
  // different place drops it instead of saving it against the wrong one.
  const placePhoto = useRef(initial.place?.photoUrl ?? '')
  /** The photo "Find one" brought back, which you asked for. */
  const askedPhoto = useRef('')
  const [photoLookups] = useState(latest)
  const autoTagFor = useRef<string | null>(chosen?.label ?? null)

  const todayIso = today()
  const thisYear = Number(todayIso.slice(0, 4))

  /**
   * A stored end date only means something at day precision, so switching away
   * from it must drop the one already entered — otherwise a "Jan 1998" entry
   * silently keeps the 14 March end date typed before the switch.
   */
  function changePrecision(next: DatePrecision) {
    setPrecision(next)
    if (next !== 'day') setEndedOn('')
  }

  // Escape closes the sheet, which is what every other modal on the phone does
  // and the only way out for a keyboard user on desktop.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  /**
   * A dropped pin offers the places *near* where you pressed.
   *
   * This used to reverse-geocode to a single result and silently adopt it, which
   * meant a long-press on a temple frequently saved the road outside it — and
   * because the name was filled in for you, there was nothing to suggest it was
   * wrong. Presenting the shortlist makes the choice yours, and keeps "the exact
   * spot I pressed" available for somewhere with no name at all.
   */
  useEffect(() => {
    if (!initial.coordinate || chosen) return
    const { lat, lng } = initial.coordinate
    const controller = new AbortController()

    api
      .nearby(lat, lng, 8, controller.signal)
      .then(({ results: found }) => {
        if (controller.signal.aborted) return
        setNearby(found)
        setNearbyState(found.length ? 'ready' : 'empty')
      })
      .catch(() => {
        // An abort is not a failure, and must not be reported as one. Under
        // StrictMode this effect runs twice: the first request is aborted by the
        // cleanup, and its rejection lands *after* the second request has already
        // succeeded — so without this guard the shortlist was populated and then
        // immediately replaced with "nothing named is mapped here".
        if (controller.signal.aborted) return
        setNearbyState('empty')
      })

    return () => controller.abort()
  }, [initial.coordinate, chosen])

  /**
   * Proposes tags from what OpenStreetMap says the place is.
   *
   * `historic=monument` becomes "historic, monument"; `leisure=garden` becomes
   * "garden". Only ever *added* to an empty box — a tag you typed is never
   * replaced by a guess, and the chips are still there to edit.
   */
  function choose(next: Chosen) {
    setChosen(next)
    if (!photoUrl.trim()) setLookingFor(next.label)
    if (editing || autoTagFor.current === next.label) return
    autoTagFor.current = next.label

    const proposed = proposedTags(next)
    if (!proposed.length) return
    setTagText((prev) => (prev.trim() ? prev : proposed.join(', ')))
  }

  /**
   * Fetches a photo the moment a place is chosen, unless you supplied a link.
   *
   * Previously a photo only appeared after saving and re-opening the place, so
   * every new entry looked photo-less at the one moment you were paying attention
   * to it. Only the URL is ever stored, so doing this eagerly costs nothing but
   * one request.
   */
  useEffect(() => {
    if (!chosen || photoUrl.trim()) return

    let cancelled = false
    api
      .findPhoto(
        chosen.existingId
          ? { placeId: chosen.existingId }
          : { name: chosen.name, lat: chosen.lat, lng: chosen.lng },
      )
      .then((result) => {
        // Never clobber a link typed while the lookup was in flight.
        if (cancelled || !result.photoUrl) return
        placePhoto.current = result.photoUrl
        setPhotoUrl((prev) => prev || result.photoUrl!)
      })
      .catch(() => {
        /* a missing photo is not an error worth showing */
      })
      .finally(() => {
        if (!cancelled) setLookingFor(null)
      })

    return () => {
      cancelled = true
    }
    // photoUrl is deliberately not a dependency: this must run when the *place*
    // changes, not every time the URL field is typed into. The label stands for
    // the place, because `chosen` itself changes as you type a name, which
    // abandoned the lookup and left "Find one" spinning for good.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen?.label])

  /** The spinner starts with the keystroke; the effect below only does the fetching. */
  function changeQuery(next: string) {
    setQuery(next)
    const searchable = next.trim().length >= 2
    setSearching(searchable)
    if (!searchable) setResults([])
  }

  // Debounced place search.
  const timerRef = useRef<number | undefined>(undefined)
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return

    const controller = new AbortController()
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      api
        .geocode(q, controller.signal)
        .then((r) => {
          if (!controller.signal.aborted) setResults(r.results)
        })
        // Same abort race as the nearby lookup above: a cancelled search must not
        // wipe the results of the one that replaced it.
        .catch(() => {
          if (!controller.signal.aborted) setResults([])
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false)
        })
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

  /** Your own tags first, then the starter set. See src/lib/tags.ts. */
  const tagSuggestions = useMemo(() => suggestTags(knownTags, tags), [knownTags, tags])

  function addTag(tag: string) {
    setTagText((prev) => (prev.trim() ? `${prev.replace(/,\s*$/, '')}, ${tag}` : tag))
  }

  /**
   * Trips created here are held in local state as well as sent to the server.
   *
   * The parent's `trips` prop comes from the cached atlas query, which is only
   * refetched after a successful save — so without this the trip you just made
   * would not be in the dropdown you made it for.
   */
  const allTrips = useMemo(() => [...localTrips, ...trips], [localTrips, trips])

  async function createTrip() {
    const title = newTripTitle.trim()
    if (!title || creatingTrip) return

    setCreatingTrip(true)
    setError(null)
    try {
      // Seeded with this entry's date, which is almost always the trip's start.
      const { trip } = await api.createTrip({ title, startDate: visitedOn })
      setLocalTrips((prev) => [trip, ...prev])
      setTripId(trip.id)
      setNewTripTitle('')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create that trip.')
    } finally {
      setCreatingTrip(false)
    }
  }

  async function findPhoto() {
    if (!chosen || findingPhoto) return
    const wanted = photoLookups.start()
    setRefinding(true)
    try {
      const result = await api.findPhoto(
        chosen.existingId
          ? { placeId: chosen.existingId, refresh: true }
          : { name: chosen.name, lat: chosen.lat, lng: chosen.lng },
      )
      // A reply for a place you have since changed belongs to that place, not this one.
      if (wanted() && result.photoUrl) {
        placePhoto.current = result.photoUrl
        askedPhoto.current = result.photoUrl
        setPhotoUrl(result.photoUrl)
      }
    } catch {
      if (wanted()) setError('Could not find a photo for that place.')
    } finally {
      if (wanted()) setRefinding(false)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!chosen) {
      setError('Pick a place first.')
      return
    }
    // "Use the exact spot" deliberately leaves the name blank for you to fill in;
    // the server would reject it, so catch it here with a message that says what
    // to do rather than a 422.
    if (!chosen.name.trim()) {
      setError('Give this place a name.')
      return
    }
    if (saving) return

    setSaving(true)
    setError(null)

    // A wish is the same place with no date. Everything else on the form is
    // date-bound, so nothing is lost by not sending it.
    if (mode === 'wish') {
      try {
        await api.addWish(
          {
            id: chosen.existingId,
            name: chosen.name.trim(),
            kind: 'spot',
            lat: chosen.lat,
            lng: chosen.lng,
            countryCode: chosen.countryCode,
            countryName: chosen.countryName,
            cityName: chosen.cityName,
            osmId: chosen.osmId,
            photoUrl: photoUrl.trim() || null,
            photoAuto: photoUrl === placePhoto.current,
            photoAsked: photoUrl === askedPhoto.current,
          },
          notes.trim() || null,
        )
        onSaved()
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Could not save that wish.')
      } finally {
        setSaving(false)
      }
      return
    }

    const payload: VisitInput = {
      place: {
        id: chosen.existingId,
        name: chosen.name.trim(),
        kind: 'spot',
        lat: chosen.lat,
        lng: chosen.lng,
        countryCode: chosen.countryCode,
        countryName: chosen.countryName,
        cityName: chosen.cityName,
        osmId: chosen.osmId,
        photoUrl: photoUrl.trim() || null,
        photoAuto: photoUrl === placePhoto.current,
        photoAsked: photoUrl === askedPhoto.current,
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
        <header className="flex shrink-0 items-center justify-between border-b border-line-soft px-4 py-3">
          <button type="button" onClick={onClose} className="tap-target -ml-2 px-2 text-ink-dim">
            Cancel
          </button>
          <h2 className="font-semibold">
            {editing ? 'Edit entry' : mode === 'wish' ? 'Add a wish' : 'Add a place'}
          </h2>
          <button
            type="submit"
            disabled={saving || !chosen}
            className="tap-target -mr-2 px-2 font-medium text-accent disabled:opacity-40"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 pb-safe">
          {/* --- been there, or want to go? ---
              Hidden while editing: an existing entry is already one or the other,
              and offering to change it here would mean silently deleting a visit. */}
          {!editing && (
            <div className="flex gap-1.5 rounded-xl bg-void/50 p-1">
              {(
                [
                  ['visit', 'I have been'],
                  ['wish', 'I want to go'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMode(value)}
                  aria-pressed={mode === value}
                  className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${
                    mode === value
                      ? value === 'wish'
                        ? 'bg-violet/20 text-violet'
                        : 'bg-accent/20 text-accent'
                      : 'text-ink-faint active:bg-raise'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* --- where --- */}
          <section>
            <label className="mb-1.5 block text-xs text-ink-faint">
              Where
            </label>

            {chosen ? (
              <div className="flex items-start gap-3 rounded-xl bg-void/50 p-3">
                <span className="mt-0.5 shrink-0 text-gold">
                  <IconPin size={22} />
                </span>
                <div className="min-w-0 flex-1">
                  {/* Editable, for two reasons: "the exact spot I pressed" has no
                      name until you give it one, and a geocoder's idea of a name
                      ("Tour Eiffel") is not always the one you think in. */}
                  <input
                    value={chosen.name}
                    onChange={(e) => setChosen({ ...chosen, name: e.target.value })}
                    placeholder="Name this place"
                    aria-label="Place name"
                    autoFocus={!chosen.name}
                    className="w-full truncate rounded bg-transparent font-medium outline-none focus:bg-raise"
                  />
                  <p className="truncate text-sm text-ink-faint">{chosen.label}</p>
                  <p className="mt-0.5 text-[11px] text-ink-faint">
                    {chosen.lat.toFixed(4)}, {chosen.lng.toFixed(4)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setChosen(null)
                    photoLookups.cancel()
                    setRefinding(false)
                    askedPhoto.current = ''
                    if (photoUrl === placePhoto.current) setPhotoUrl('')
                    changeQuery('')
                    // A dropped pin goes back to its shortlist, which is asked for again.
                    if (initial.coordinate) setNearbyState('loading')
                  }}
                  className="-m-2 p-2 text-sm text-ink-dim"
                >
                  Change
                </button>
              </div>
            ) : initial.coordinate ? (
              /* --- long-pressed a spot on the globe ---
                 The shortlist, not a single guessed name. */
              <NearbyPicker
                coordinate={initial.coordinate}
                state={nearbyState}
                results={nearby}
                onPick={(hit) => choose({ ...hit })}
                onUseExactSpot={() =>
                  choose({
                    name: '',
                    label: `${initial.coordinate!.lat.toFixed(4)}, ${initial.coordinate!.lng.toFixed(4)}`,
                    lat: initial.coordinate!.lat,
                    lng: initial.coordinate!.lng,
                    countryCode: nearby[0]?.countryCode ?? null,
                    countryName: nearby[0]?.countryName ?? null,
                    cityName: nearby[0]?.cityName ?? null,
                    osmId: null,
                  })
                }
              />
            ) : (
              <>
                <div className="relative">
                  <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink-faint">
                    <IconSearch size={19} />
                  </span>
                  <input
                    value={query}
                    onChange={(e) => changeQuery(e.target.value)}
                    onKeyDown={(e) => {
                      // Enter picks the top hit, so a whole entry can be added
                      // without ever leaving the keyboard.
                      if (e.key !== 'Enter' || !results[0]) return
                      e.preventDefault()
                      choose({ ...results[0] })
                      changeQuery('')
                    }}
                    placeholder="Search a place, or long-press the map"
                    autoFocus
                    className="field pl-11"
                  />
                  {searching && (
                    <span className="absolute top-1/2 right-3.5 -translate-y-1/2 text-ink-faint">
                      <IconSpinner size={18} />
                    </span>
                  )}
                </div>
                {!searching && query.trim().length >= 2 && results.length === 0 && (
                  <p className="mt-2 text-sm text-ink-faint">
                    Nothing found. Try a shorter name, or long-press the globe to drop a pin where
                    you remember it being.
                  </p>
                )}
                {results.length > 0 && (
                  <ul className="mt-2 max-h-60 overflow-y-auto rounded-xl bg-void/50">
                    {results.map((r, i) => (
                      <li key={`${r.osmId ?? i}-${r.lat}`}>
                        <button
                          type="button"
                          onClick={() => {
                            choose({ ...r })
                            changeQuery('')
                          }}
                          className="w-full px-3.5 py-2.5 text-left active:bg-raise"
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

          {/* --- when ---
              Precision is chosen *first*, because it decides which control you
              get. Asking for a full date and then quietly discarding two thirds
              of it was the old behaviour, and it meant a "1998" memory could
              only be entered by inventing a January the 1st you never claimed.

              A wish has no date by definition, so the whole section goes. */}
          <section className={mode === 'wish' ? 'hidden' : undefined}>
            <label className="mb-1.5 block text-xs text-ink-faint">
              When
            </label>

            <div className="mb-2 flex gap-1.5">
              {PRECISIONS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => changePrecision(p.value)}
                  aria-pressed={precision === p.value}
                  className={`flex-1 rounded-lg px-2 py-2 text-xs transition-colors ${
                    precision === p.value
                      ? 'bg-accent/20 text-accent'
                      : 'bg-void/50 text-ink-faint active:bg-raise'
                  }`}
                >
                  <span className="block font-medium">{p.label}</span>
                  <span className="block opacity-70">{p.hint}</span>
                </button>
              ))}
            </div>

            {precision === 'day' && (
              <input
                type="date"
                value={visitedOn}
                max={todayIso}
                onChange={(e) => setVisitedOn(e.target.value)}
                required
                aria-label="Date visited"
                className="field"
              />
            )}

            {precision === 'month' && (
              <input
                type="month"
                value={visitedOn.slice(0, 7)}
                max={todayIso.slice(0, 7)}
                onChange={(e) =>
                  // The month picker gives yyyy-MM; the column stores a full
                  // ISO date, so it is anchored to the first of that month.
                  setVisitedOn(e.target.value ? `${e.target.value}-01` : visitedOn)
                }
                required
                aria-label="Month visited"
                className="field"
              />
            )}

            {precision === 'year' && (
              <input
                type="number"
                inputMode="numeric"
                value={visitedOn.slice(0, 4)}
                min={EARLIEST_YEAR}
                max={thisYear}
                step={1}
                onChange={(e) => {
                  const year = e.target.value.slice(0, 4)
                  if (year.length === 4) setVisitedOn(`${year}-01-01`)
                }}
                required
                placeholder="1998"
                aria-label="Year visited"
                className="field"
              />
            )}

            {/* --- the escape hatch ---
                Requiring a date is the single biggest reason a travel log gets
                abandoned: you remember the place perfectly and the date not at
                all, and rather than invent one you close the form. This records
                what you actually know — the year — and says so in the entry
                instead of pretending to a day. */}
            {precision !== 'year' && (
              <button
                type="button"
                onClick={() => {
                  changePrecision('year')
                  setVisitedOn(`${thisYear}-01-01`)
                }}
                className="mt-2 w-full rounded-xl border border-dashed border-line px-3.5 py-2.5 text-sm text-ink-dim active:bg-raise"
              >
                I don&apos;t remember when — just record the year
              </button>
            )}

            {/* A single day is the only precision where an end date says
                anything — "Jan 1998 to Jan 1998" is noise. */}
            {precision === 'day' && (
              <details className="mt-2" open={Boolean(endedOn)}>
                <summary className="cursor-pointer text-sm text-ink-faint">
                  Stayed more than a day?
                </summary>
                <input
                  type="date"
                  value={endedOn}
                  min={visitedOn}
                  max={todayIso}
                  onChange={(e) => setEndedOn(e.target.value)}
                  aria-label="Date left"
                  className="field mt-2"
                />
              </details>
            )}
          </section>

          {/* --- what --- */}
          <section className="space-y-3">
            <label className="block text-xs text-ink-faint">
              {mode === 'wish' ? 'Why you want to go' : 'Memory'}
            </label>
            {mode === 'visit' && (
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="A short title"
                className="field"
              />
            )}
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                mode === 'wish'
                  ? 'What draws you to it? (optional)'
                  : 'What do you want to remember about this?'
              }
              rows={4}
              className="field resize-none"
            />

            <div className={`flex items-center gap-0.5 ${mode === 'wish' ? 'hidden' : ''}`}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(rating === n ? 0 : n)}
                  aria-label={`Rate ${n} out of 5`}
                  aria-pressed={n <= rating}
                  className={`grid h-11 w-11 place-items-center transition-colors ${
                    n <= rating ? 'text-gold' : 'text-ink-faint/50'
                  }`}
                >
                  <IconStar size={28} filled={n <= rating} />
                </button>
              ))}
            </div>

            {mode === 'visit' && (
              <input
                value={tagText}
                onChange={(e) => setTagText(e.target.value)}
                placeholder="Tags, comma separated"
                className="field"
              />
            )}

            {/* Reusing an existing tag is what makes tags searchable later; a
                free-text box alone reliably produces "food", "Food" and
                "foodie" for the same idea. */}
            {mode === 'visit' && tagSuggestions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {tagSuggestions.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => addTag(tag)}
                    className="rounded-full bg-accent/10 px-2.5 py-1 text-xs wrap-anywhere text-accent active:bg-accent/25"
                  >
                    + {tag}
                  </button>
                ))}
              </div>
            )}

            {/* --- trip ---
                Ten places on one Delhi trip belong under one heading. The trip
                can be created from right here: making you leave the form to
                create one first is exactly why the field went unused before. */}
            <div className={`space-y-2 ${mode === 'wish' ? 'hidden' : ''}`}>
              <label className="block text-xs text-ink-faint">
                Part of a trip
              </label>
              <select
                value={tripId}
                onChange={(e) => setTripId(e.target.value)}
                aria-label="Part of a trip"
                className="field"
              >
                <option value="">Not part of a trip</option>
                {allTrips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                    {t.startDate ? ` · ${t.startDate.slice(0, 4)}` : ''}
                  </option>
                ))}
              </select>

              <div className="flex gap-2">
                <input
                  value={newTripTitle}
                  onChange={(e) => setNewTripTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    createTrip()
                  }}
                  placeholder="…or name a new trip, e.g. Rajasthan, Jan 2026"
                  aria-label="New trip name"
                  className="field field-sm min-w-0 flex-1"
                />
                <button
                  type="button"
                  onClick={createTrip}
                  disabled={!newTripTitle.trim() || creatingTrip}
                  className="flex shrink-0 items-center gap-1 rounded-lg bg-accent/15 px-3 text-sm text-accent disabled:opacity-40"
                >
                  {creatingTrip ? <IconSpinner size={16} /> : <IconPlus size={16} />}
                  Create
                </button>
              </div>
            </div>
          </section>

          {/* --- photo --- */}
          <section>
            <label className="mb-1.5 block text-xs text-ink-faint">
              Photo
            </label>
            <div className="flex gap-2">
              <input
                value={photoUrl}
                onChange={(e) => setPhotoUrl(e.target.value)}
                placeholder="https://… or /photos/mine.jpg"
                inputMode="url"
                className="field min-w-0 flex-1"
              />
              <button
                type="button"
                onClick={findPhoto}
                disabled={!chosen || findingPhoto}
                className="tap-target grid shrink-0 place-items-center rounded-xl bg-accent/15 px-3 text-sm text-accent disabled:opacity-40"
              >
                {findingPhoto ? <IconSpinner size={18} /> : 'Find one'}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-faint">
              Only the link is stored, never the image — so photos cost no storage. Leave it blank
              and one is found for you from Wikimedia.
            </p>
            {/* Preview only https links and this app's own photo paths, the same rule
                the server applies when it stores them. */}
            {/^(https:\/\/|\/(photos\/|api\/photo\/file\?))/i.test(photoUrl.trim()) && (
              <img
                src={photoUrl.trim()}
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

/**
 * What a long-press offers: the named places around the point you pressed.
 *
 * Ordered nearest-first by the geocoder. "The exact spot" stays at the bottom
 * rather than the top, because a named place is nearly always the better answer
 * and an unnamed coordinate is the fallback, not the default.
 */
function NearbyPicker({
  coordinate,
  state,
  results,
  onPick,
  onUseExactSpot,
}: {
  coordinate: { lng: number; lat: number }
  state: 'idle' | 'loading' | 'ready' | 'empty'
  results: GeocodeResult[]
  onPick: (hit: GeocodeResult) => void
  onUseExactSpot: () => void
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-ink-dim">
        {state === 'loading'
          ? 'Looking for places here…'
          : state === 'empty'
            ? 'Nothing named is mapped here.'
            : 'Which of these did you mean?'}
      </p>

      {state === 'loading' && (
        <div className="grid place-items-center py-6 text-accent">
          <IconSpinner size={28} />
        </div>
      )}

      {results.length > 0 && (
        <ul className="max-h-64 overflow-y-auto rounded-xl bg-void/50">
          {results.map((hit, i) => (
            <li key={`${hit.osmId ?? i}-${hit.lat}`}>
              <button
                type="button"
                onClick={() => onPick(hit)}
                className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left active:bg-raise"
              >
                <span className="shrink-0 text-gold">
                  <IconPin size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{hit.name}</span>
                  <span className="block truncate text-sm text-ink-faint">{hit.label}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {state !== 'loading' && (
        <button
          type="button"
          onClick={onUseExactSpot}
          className="w-full rounded-xl border border-dashed border-line px-3.5 py-3 text-left text-sm active:bg-raise"
        >
          <span className="block font-medium text-ink-dim">Use the exact spot I pressed</span>
          <span className="block text-[11px] text-ink-faint">
            {coordinate.lat.toFixed(4)}, {coordinate.lng.toFixed(4)} — you name it yourself
          </span>
        </button>
      )}
    </div>
  )
}

function proposedTags(place: Chosen): string[] {
  return tagsFromOsm({ osmKey: place.osmKey ?? null, osmValue: place.osmValue ?? null })
}

/** Today where you are. The UTC date is still yesterday early on an Indian morning. */
function today(): string {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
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

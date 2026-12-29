import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import type { AtlasPlace, AtlasVisit } from '@shared/types'
import MapGlobe from '@/components/MapGlobe'
import type { SelectedFeature, SelectedLeg } from '@/components/MapGlobe'
import BottomSheet from '@/components/BottomSheet'
import PlacePanel from '@/components/PlacePanel'
import PlaceForm from '@/components/PlaceForm'
import type { PlaceFormInitial } from '@/components/PlaceForm'
import TimelineScrubber from '@/components/TimelineScrubber'
import { useAtlas, ATLAS_KEY } from '@/hooks/useAtlas'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { UnauthorizedError, api } from '@/lib/api'
import ShowFilter from '@/components/ShowFilter'
import type { CityOption, Show } from '@/components/ShowFilter'
import PlaceSearch from '@/components/PlaceSearch'
import { boundsOf, filterIndex, buildGeo } from '@/lib/atlas'
import { visitedCities } from '@/lib/cityGroups'
import Toast from '@/components/Toast'
import LoginDialog from '@/components/LoginDialog'
import { READ_ONLY_MESSAGE, canEdit } from '@/lib/access'
import type { Access } from '@/lib/access'
import { maybeShowOnThisDay } from '@/lib/notify'
import { useHideNav } from '@/components/Shell'
import type { ResolvedTheme, ThemeChoice } from '@/lib/theme'
import {
  IconCompass,
  IconRoute,
  IconSearch,
  IconSpinner,
  IconX,
} from '@/components/icons'

/**
 * Floating chrome buttons. 48px square rather than the 44px minimum, with a
 * 26px icon inside: these sit over a busy basemap on a phone held one-handed,
 * and the old text-glyph buttons were both smaller than this and invisible on
 * any device whose fonts lacked the glyph.
 */
const CHROME_BUTTON = 'glass grid h-12 w-12 place-items-center rounded-xl active:scale-95'

/** Width of the desktop slide-over (400px) plus its 1rem inset on each side. */
const PANEL_WIDTH = '432px'

interface GlobeRouteProps {
  onLocked: () => void
  theme: ResolvedTheme
  themeChoice: ThemeChoice
  onCycleTheme: () => void
  access: Access
  onSignedIn: () => void
}

export default function GlobeRoute({ onLocked, theme, access, onSignedIn }: GlobeRouteProps) {
  const { index, geo, isLoading, error } = useAtlas()
  const isDesktop = useIsDesktop()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()

  const [selected, setSelected] = useState<SelectedFeature | null>(null)
  /** A tapped journey line. Mutually exclusive with `selected`. */
  const [leg, setLeg] = useState<SelectedLeg | null>(null)
  const [sheetHeight, setSheetHeight] = useState(0)
  const [timeCutoff, setTimeCutoff] = useState<number | null>(null)
  const [showArcs, setShowArcs] = useState(true)
  /** Bumped by the wordmark to send the camera back to the landing view. */
  const [homeSignal, setHomeSignal] = useState(0)
  /**
   * Bumped to throw away a broken map and build a new one.
   *
   * Used as MapGlobe's React key, so incrementing it unmounts the dead map — GL
   * context, sources, layers and all — and mounts a fresh one. That is the only
   * recovery available for a lost WebGL context, and it is also the simplest cure
   * for a basemap that never loaded.
   */
  const [mapGeneration, setMapGeneration] = useState(0)
  /** What went wrong with the map, if anything, for the toast. */
  const [mapTrouble, setMapTrouble] = useState<'context-lost' | 'style-failed' | null>(null)

  const onMapCrash = useCallback((reason: 'context-lost' | 'style-failed') => {
    setMapTrouble(reason)
    // A rebuild is worth trying once per fault, not in a loop: if the basemap CDN
    // is down, remounting forever would spin the phone's radio and battery for
    // nothing. The toast offers the retry instead, so it is the user's call.
    setMapGeneration((n) => (reason === 'context-lost' ? n + 1 : n))
  }, [])
  const [form, setForm] = useState<PlaceFormInitial | null>(null)
  /** Text to open the search with: a place shared into the app. */
  const [searchSeed, setSearchSeed] = useState('')
  const [tag, setTag] = useState<string | null>(null)
  /** Countries only, cities only, or one city's places. */
  const [show, setShow] = useState<Show>({ kind: 'all' })
  /** A single year to show, instead of everything up to a cutoff. */
  const [year, setYear] = useState<number | null>(null)
  const [searching, setSearching] = useState(false)
  /**
   * An entry deleted a moment ago, still recoverable.
   *
   * It is hidden from the view immediately and only actually deleted when the
   * toast expires. That is the opposite way round from a confirmation dialog,
   * which asks you to be certain before you can possibly know — here the entry
   * appears to be gone at once, and taking it back is one tap.
   */
  const [pendingDelete, setPendingDelete] = useState<AtlasVisit | null>(null)
  const [signingIn, setSigningIn] = useState(false)
  /** Shown when a visitor touches something that would change the diary. */
  const [blocked, setBlocked] = useState(false)

  const editable = canEdit(access)


  /**
   * One-shot deep links: the tab bar's Add button (?add=1), the search shortcut
   * (?search=1), and a place shared in from another app (?add=1&q=…&lat=&lng=).
   * Each is acted on once and then removed, so Back does not reopen it.
   */
  useEffect(() => {
    const add = searchParams.get('add')
    const wantsSearch = searchParams.get('search')
    if (!add && !wantsSearch) return

    const q = (searchParams.get('q') ?? '').slice(0, 120)
    const lat = Number(searchParams.get('lat'))
    const lng = Number(searchParams.get('lng'))
    const hasCoord =
      searchParams.has('lat') && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180

    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const k of ['add', 'search', 'q', 'lat', 'lng', 'source']) next.delete(k)
        return next
      },
      { replace: true },
    )

    if (wantsSearch) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-shot link arriving in the URL is an outside event; it must open its dialog and clear the params together
      setSearchSeed('')
      setSearching(true)
      return
    }
    if (!editable) {
      setBlocked(true)
      return
    }
    setSelected(null)
    if (hasCoord) setForm({ coordinate: { lat, lng } })
    else if (q) {
      setSearchSeed(q)
      setSearching(true)
    } else setForm({})
  }, [searchParams, setSearchParams, editable])

  // A lapsed session should land on the passcode screen, not an error toast.
  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])

  // ?place=<id> and ?wish=<id> make a specific pin linkable, and survive a
  // reload — which is what lets the passport link straight into one memory.
  // Only a change of the address opens a place. Closing one clears the selection
  // a moment before the address, and looking again then would reopen it.
  const openFromAddress = useEffectEvent(() => {
    if (!index) return

    const placeId = searchParams.get('place')
    if (placeId && selected?.id !== placeId) {
      const place = index.placesById.get(placeId)
      if (place) {
        setSelected({ tier: 'spot', id: place.id, name: place.name, lng: place.lng, lat: place.lat })
        return
      }
    }

    const wishId = searchParams.get('wish')
    if (wishId && selected?.id !== wishId) {
      const wish = index.payload.wishes.find((w) => w.id === wishId)
      const place = wish ? index.placesById.get(wish.placeId) : undefined
      if (wish && place) {
        setSelected({ tier: 'wish', id: wish.id, name: place.name, lng: place.lng, lat: place.lat })
      }
    }
  })
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- follows the URL (links, Back, reload) into the same state a tap on the map sets
    openFromAddress()
  }, [index, searchParams])

  const select = useCallback(
    (feature: SelectedFeature | null) => {
      setSelected(feature)
      // A place and a leg are two answers to "what am I looking at", so opening
      // one closes the other rather than leaving both highlighted at once.
      if (feature) setLeg(null)
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('place')
          next.delete('wish')
          if (feature?.tier === 'spot') next.set('place', feature.id)
          else if (feature?.tier === 'wish') next.set('wish', feature.id)
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const refresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ATLAS_KEY })
  }, [queryClient])

  /** Hides the entry and starts the undo window. Nothing is sent yet. */
  const onDeleteVisit = useCallback(
    (visit: AtlasVisit) => {
      // Committing any delete already waiting keeps this to one pending entry,
      // which is what lets the toast say exactly what it is about.
      // The refresh afterwards matters: only the newest one is hidden by hand.
      if (pendingDelete) void api.deleteVisit(pendingDelete.id).then(refresh, refresh)
      setPendingDelete(visit)
      select(null)
    },
    [pendingDelete, refresh, select],
  )

  /** The undo window closed: actually delete it. */
  const commitDelete = useCallback(async () => {
    const visit = pendingDelete
    setPendingDelete(null)
    if (!visit) return
    try {
      await api.deleteVisit(visit.id)
      refresh()
    } catch (err) {
      if (err instanceof UnauthorizedError) onLocked()
      // Any other failure means the row is still there, and the refresh below
      // brings it back into view rather than leaving it invisible but present.
      else refresh()
    }
  }, [pendingDelete, refresh, onLocked])

  /** Nothing was ever sent, so taking it back is just forgetting the intent. */
  const undoDelete = useCallback(() => setPendingDelete(null), [])

  // Leaving the page must not silently cancel a delete the user asked for.
  useEffect(() => {
    if (!pendingDelete) return
    const id = pendingDelete.id
    const flush = () => {
      void api.deleteVisit(id).catch(() => {})
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [pendingDelete])

  // Nor must going to another tab in the app: that unmounts this page, and the
  // toast's timer with it, without a pagehide.
  const pendingRef = useRef(pendingDelete)
  useLayoutEffect(() => {
    pendingRef.current = pendingDelete
  }, [pendingDelete])
  useEffect(
    () => () => {
      if (pendingRef.current) void api.deleteVisit(pendingRef.current.id).then(refresh, refresh)
    },
    [refresh],
  )

  const closeSheet = useCallback(() => select(null), [select])

  // On a phone the place sheet covers the bottom of the screen, tab bar included.
  useHideNav(Boolean(selected) && !isDesktop)

  /**
   * Opens one end of the highlighted leg.
   *
   * `select` already clears the leg, so tapping an end swaps the leg card for
   * that place's panel rather than stacking one on top of the other.
   */
  const goToLegEnd = useCallback(
    (placeId: string) => {
      const place = index?.placesById.get(placeId)
      if (!place) return
      setTag(null)
      select({ tier: 'spot', id: place.id, name: place.name, lng: place.lng, lat: place.lat })
    },
    [index, select],
  )

  /**
   * Adds a place to the wishlist, or removes it if it is already there.
   *
   * The wishlist shares the `places` table with visited entries, so a wish
   * carries the same coordinates and country as the eventual visit will — which
   * is what lets "I have been now" skip the geocoder entirely.
   */
  const onToggleWish = useCallback(
    async (place: AtlasPlace) => {
      if (!index) return
      const existing = index.wishByPlace.get(place.id)
      try {
        if (existing) {
          await api.removeWish(existing.id)
          select(null)
        } else {
          await api.addWish({
            id: place.id,
            name: place.name,
            kind: place.kind,
            lat: place.lat,
            lng: place.lng,
            countryCode: place.countryCode,
            countryName: place.countryName,
            cityName: place.cityName,
          })
        }
        refresh()
      } catch (err) {
        if (err instanceof UnauthorizedError) onLocked()
      }
    },
    [index, refresh, select, onLocked],
  )

  /** Turns a wish into a diary entry, with the place already filled in. */
  const onVisitWish = useCallback(
    (place: AtlasPlace) => {
      select(null)
      setForm({ place })
    },
    [select],
  )

  // Every tag with its count: the filter menu shows both, and the add form takes
  // just the names as one-tap chips so the same idea does not end up stored as
  // "food", "Food" and "foodie" across three entries.
  const tagCounts = useMemo(() => {
    if (!index) return []
    const counts = new Map<string, number>()
    for (const visit of index.payload.visits) {
      for (const t of visit.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t, count]) => ({ tag: t, count }))
  }, [index])

  const knownTags = useMemo(() => tagCounts.map((t) => t.tag), [tagCounts])

  /** Countries already in the diary — a ranking hint for the place search. */
  const visitedCountries = useMemo(() => {
    if (!index) return []
    return [
      ...new Set(
        index.payload.places
          .map((p) => p.countryCode)
          .filter((c): c is string => Boolean(c)),
      ),
    ]
  }, [index])

  // Cmd/Ctrl-K and "/" open search, which is what every other app on the machine
  // has trained your hands to expect.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing = target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault()
        setSearchSeed('')
        setSearching(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // A tag that stops existing (its last entry deleted or retagged) must not leave
  // the globe filtered to nothing with no way back.
  if (tag && !knownTags.includes(tag)) setTag(null)

  // Same for a year whose last entry has just been deleted or redated.
  if (year && index && !index.years.includes(year)) setYear(null)

  /**
   * The filtered view of the diary.
   *
   * Filtering the index rather than the rendered layers means the country
   * bubbles, the arcs and the timeline years all describe the filtered set for
   * free — they are all derived from `visits`.
   */
  const hidden = useMemo(
    () => (pendingDelete ? new Set([pendingDelete.id]) : undefined),
    [pendingDelete],
  )
  // Grouped over the whole diary, so filtering never moves a place to another city.
  const cityOf = useMemo(() => (index ? visitedCities(index) : null), [index])

  /** Every city there is to pick, alphabetical within its country. */
  const cityOptions = useMemo(() => {
    const options = new Map<string, CityOption>()
    for (const [placeId, city] of cityOf ?? []) {
      const option = options.get(city.key)
      if (option) option.places += 1
      else {
        const countryName = index?.placesById.get(placeId)?.countryName ?? 'Elsewhere'
        options.set(city.key, { ...city, countryName, places: 1 })
      }
    }
    return [...options.values()].sort(
      (a, b) => a.countryName.localeCompare(b.countryName) || a.name.localeCompare(b.name),
    )
  }, [cityOf, index])

  const cityKey = show.kind === 'city' ? show.key : null
  const cityName = cityOptions.find((c) => c.key === cityKey)?.name ?? null

  // A city whose last entry has gone, like a tag or a year.
  if (index && cityKey && !cityName) setShow({ kind: 'all' })

  const cityPlaceIds = useMemo(
    () => (cityKey ? new Set([...(cityOf ?? [])].filter(([, c]) => c.key === cityKey).map(([id]) => id)) : null),
    [cityOf, cityKey],
  )

  /** Picking a city flies to it. */
  const focus = useMemo(() => {
    if (!cityKey || !cityPlaceIds?.size || !index) return null
    return { key: cityKey, bounds: boundsOf(index.payload.places.filter((p) => cityPlaceIds.has(p.id))) }
  }, [cityKey, cityPlaceIds, index])

  const onShowChange = useCallback(
    (next: Show) => {
      select(null)
      setLeg(null)
      // The scrubber may be parked before you ever went there, which would answer
      // "show me Goa" with an empty map.
      setTimeCutoff(null)
      setShow(next)
    },
    [select],
  )

  const view = useMemo(
    () => (index ? filterIndex(index, { tag, year, placeIds: cityPlaceIds, hideVisitIds: hidden }) : null),
    [index, tag, year, cityPlaceIds, hidden],
  )
  const onlyTier = show.kind === 'tier' ? show.tier : null
  // Rebuilt only when something is actually filtered; otherwise the cached geo
  // from the query is reused untouched.
  const viewGeo = useMemo(
    () =>
      view && cityOf && (view !== index || onlyTier) ? buildGeo(view, cityOf, onlyTier ?? 'spots') : geo,
    [view, index, geo, cityOf, onlyTier],
  )

  /**
   * The four counts in the wordmark, for whatever is currently in view.
   *
   * Derived from `view` rather than `index` so they follow the tag filter and the
   * pending-delete — the card is a description of the globe under it, not of the
   * database.
   */
  const counts = useMemo(() => {
    const countries = new Set<string>()
    const cities = new Set<string>()
    let places = 0
    for (const place of view?.payload.places ?? []) {
      if ((view?.visitsByPlace.get(place.id) ?? []).length === 0) continue
      places += 1
      if (place.countryCode) countries.add(place.countryCode)
      const city = cityOf?.get(place.id)
      if (city) cities.add(city.key)
    }
    return { countries: countries.size, cities: cities.size, places }
  }, [view, cityOf])

  // "On this day", once per day, if it is switched on in settings.
  useEffect(() => {
    if (!index) return
    const now = new Date()
    const monthDay = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const entries = index.chronological
      .filter((v) => v.precision === 'day' && v.visitedOn.slice(5) === monthDay)
      .map((v) => ({
        year: v.visitedOn.slice(0, 4),
        placeName: v.place.name,
        placeId: v.place.id,
        title: v.title,
      }))
    void maybeShowOnThisDay(entries)
  }, [index])

  if (isLoading || !index || !geo || !view || !viewGeo) {
    return (
      <div className="grid min-h-dvh place-items-center bg-void">
        <div className="text-accent" role="status" aria-label="Loading your diary">
          <IconSpinner size={40} />
        </div>
      </div>
    )
  }

  const isEmpty = view.chronological.length === 0

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-void">
      <MapGlobe
        key={mapGeneration}
        geo={viewGeo}
        selected={selected}
        onSelect={select}
        homeSignal={homeSignal}
        onCrash={onMapCrash}
        leg={leg}
        onSelectLeg={setLeg}
        onOpenPlace={goToLegEnd}
        // A visitor's long-press must not open the add form. It goes through the
        // same guard as the + button, so the answer is the read-only toast rather
        // than a form that cannot save.
        onLongPress={
          editable
            ? (lngLat) => setForm({ coordinate: lngLat })
            : () => setBlocked(true)
        }
        timeCutoff={timeCutoff}
        showArcs={showArcs}
        // One city shows its places from any height. A place opened from the
        // countries or cities view has to be drawn, or you would land on nothing.
        tier={show.kind === 'city' ? 'spots' : selected?.tier === 'spot' ? null : onlyTier}
        focus={focus}
        bottomInset={sheetHeight}
        theme={theme}
      />

      {/* --- top bar ---
          Search on the left, the wordmark in the middle, the controls on the
          right — all on one row, so the title reads as part of the chrome rather
          than as a card floating below it.

          On desktop the panel is a fixed slide-over on the right, so the
          controls shift left to stay reachable rather than hiding beneath it. */}
      <header
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 p-3 pt-safe px-safe transition-[padding] duration-300"
        style={{ paddingRight: isDesktop && selected ? PANEL_WIDTH : undefined }}
      >
        <div className="pointer-events-auto flex shrink-0 gap-2">
          <button
            onClick={() => {
              setSearchSeed('')
              setSearching(true)
            }}
            aria-label="Search places"
            title="Search places — Ctrl K"
            className={`${CHROME_BUTTON} text-ink-dim sm:flex sm:w-auto sm:items-center sm:justify-start sm:gap-2.5 sm:px-3.5`}
          >
            <IconSearch size={22} />
            <span className="hidden truncate text-sm sm:inline">Search</span>
            <kbd className="hidden rounded-md border border-line px-1.5 text-[11px] text-ink-faint lg:inline">Ctrl K</kbd>
          </button>
        </div>

        {/* The wordmark. Tapping it clears the selection, the tag filter and the
            timeline — the way back to the whole globe. */}
        <div
          className={`flex min-w-0 flex-1 justify-center transition-opacity duration-200 ${
            selected && !isDesktop ? 'opacity-0' : 'opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              select(null)
              setLeg(null)
              setTag(null)
              setShow({ kind: 'all' })
              setYear(null)
              setTimeCutoff(null)
              setHomeSignal((n) => n + 1)
            }}
            title="Back to the whole globe"
            className="glass pointer-events-auto min-w-0 rounded-2xl px-2 py-2 text-center active:scale-[0.98] min-[360px]:px-4"
          >
            <h1 className="font-display truncate text-base leading-tight font-semibold">
              My World Diary
            </h1>
            {/* Outside in, the same order the globe itself resolves. Only breaks
                between pairs, so a number never parts from its word. */}
            <p className="mt-0.5 text-[11px] leading-tight text-ink-faint tabular-nums">
              <span className="block">
                <span className="whitespace-nowrap">
                  <b className="font-semibold text-ink-dim">{counts.countries}</b>{' '}
                  {counts.countries === 1 ? 'country' : 'countries'} ·
                </span>{' '}
                <span className="whitespace-nowrap">
                  <b className="font-semibold text-ink-dim">{counts.cities}</b>{' '}
                  {counts.cities === 1 ? 'city' : 'cities'} ·
                </span>{' '}
                <span className="whitespace-nowrap">
                  <b className="font-semibold text-ink-dim">{counts.places}</b>{' '}
                  {counts.places === 1 ? 'place' : 'places'}
                </span>
              </span>
              {(index.payload.wishes.length > 0 || tag || year || cityName) && (
                <span className="block truncate">
                  {[
                    cityName,
                    year,
                    index.payload.wishes.length > 0 && `${index.payload.wishes.length} wished`,
                    tag && `#${tag}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </p>
          </button>
        </div>

        {/* Map display controls. Navigation (passport, settings, lock, theme)
            lives in the app's tab bar / rail now, so the map keeps only what
            changes the map. */}
        <div className="pointer-events-auto flex shrink-0 gap-2">
          <button
            onClick={() => setShowArcs((v) => !v)}
            aria-pressed={showArcs}
            aria-label="Toggle journey lines"
            title="Journey lines"
            className={`${CHROME_BUTTON} ${showArcs ? 'text-accent' : 'text-ink-faint'}`}
          >
            <IconRoute size={24} />
          </button>
        </div>
      </header>

      {/* --- empty state --- */}
      {isEmpty && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center px-8">
          <div className="glass pointer-events-auto max-w-xs rounded-2xl p-5 text-center">
            <div className="mx-auto grid h-11 w-11 place-items-center text-accent">
              <IconCompass size={40} />
            </div>
            {tag || year || cityName ? (
              <>
                <p className="mt-2 font-medium">
                  {[
                    tag ? `Nothing tagged #${tag}` : 'Nothing recorded',
                    cityName && `in ${cityName}`,
                    year && `in ${year}`,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                </p>
                <p className="mt-1 text-sm text-ink-dim">
                  Clear the filter to see the whole globe again.
                </p>
                <button
                  onClick={() => {
                    setTag(null)
                    setShow({ kind: 'all' })
                    setYear(null)
                  }}
                  className="mt-3 rounded-xl bg-accent/15 px-4 py-2 text-sm font-medium text-accent"
                >
                  Clear filter
                </button>
              </>
            ) : (
              <>
                <p className="mt-2 font-medium">Your diary is empty</p>
                <p className="mt-1 text-sm text-ink-dim">
                  Tap the <span className="text-accent">+</span> button to add the first place, or
                  long-press anywhere on the globe to drop a pin. To bring in a whole spreadsheet at
                  once, open the passport and use the import button there.
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {/* --- bottom controls: the tapped leg, timeline, add button ---
          Sits above the home indicator via pb-safe, and hides while the sheet
          is open so it never floats over the panel content. */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-[var(--nav-h)] z-20 flex flex-col gap-2 p-3 px-safe md:pb-safe transition-[opacity,padding] duration-300 ${
          selected && !isDesktop ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
        style={{ paddingRight: isDesktop && selected ? PANEL_WIDTH : undefined }}
      >
        {/* --- the tapped journey line ---
            Both ends, named and tappable. A highlighted arc on its own tells you
            the shape of the leg but not what is at either end of it, and at globe
            zoom the place markers it joins are not drawn at all — so the card is
            the part that answers "where does this go, and take me there". */}
        {leg && (
          <div className="glass pointer-events-auto mx-auto flex w-full max-w-md items-center gap-2 rounded-2xl p-2 pl-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-medium text-ink-faint">
                {leg.km.toLocaleString()} km
                {leg.at > 0 &&
                  ` · ${new Date(leg.at * 1000).toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}`}
              </p>
              <div className="mt-0.5 flex items-center gap-1.5">
                <button
                  onClick={() => goToLegEnd(leg.fromId)}
                  className="min-w-0 truncate rounded-lg px-1.5 py-1 text-sm font-semibold text-ink underline decoration-ink-faint/40 decoration-1 underline-offset-2 active:bg-raise"
                >
                  {leg.fromName}
                </button>
                <span aria-hidden className="shrink-0 text-ink-faint">
                  &rarr;
                </span>
                <button
                  onClick={() => goToLegEnd(leg.toId)}
                  className="min-w-0 truncate rounded-lg px-1.5 py-1 text-sm font-semibold text-ink underline decoration-ink-faint/40 decoration-1 underline-offset-2 active:bg-raise"
                >
                  {leg.toName}
                </button>
              </div>
            </div>
            <button
              onClick={() => setLeg(null)}
              aria-label="Clear the highlighted leg"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-ink-faint active:bg-raise"
            >
              <IconX size={22} />
            </button>
          </div>
        )}

        <div className="flex items-end gap-2">
        <ShowFilter
          show={show}
          onShowChange={onShowChange}
          cities={cityOptions}
          tags={tagCounts}
          tag={tag}
          onTagChange={setTag}
        />

        {view.years.length >= 1 && (
          <div className="min-w-0 flex-1">
            <TimelineScrubber
              allYears={index.years}
              years={view.years}
              value={timeCutoff}
              onChange={setTimeCutoff}
              year={year}
              onYearChange={setYear}
            />
          </div>
        )}

        </div>
      </div>

      {/* --- detail sheet --- */}
      <BottomSheet
        open={Boolean(selected)}
        onClose={closeSheet}
        onHeightChange={setSheetHeight}
        isDesktop={isDesktop}
        initialDetent={selected?.tier === 'spot' ? 'half' : 'half'}
      >
        {selected && (
          <PlacePanel
            index={index}
            selected={selected}
            onSelectFeature={select}
            onEditVisit={(visit) =>
              setForm({ visit, place: index.placesById.get(visit.placeId) ?? undefined })
            }
            onDeleteVisit={onDeleteVisit}
            onToggleWish={onToggleWish}
            onVisitWish={onVisitWish}
            onAddEntry={onVisitWish}
            editable={editable}
            onClose={closeSheet}
          />
        )}
      </BottomSheet>

      {form && (
        <PlaceForm
          initial={form}
          trips={index.payload.trips}
          knownTags={knownTags}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null)
            refresh()
          }}
        />
      )}

      {searching && (
        <PlaceSearch
          index={index}
          preferredCountries={visitedCountries}
          initialQuery={searchSeed}
          onClose={() => setSearching(false)}
          onPickExisting={(place) => {
            setSearching(false)
            // Clearing the filters first, or the place you just searched for
            // could be filtered out of the very view you are being sent to.
            setTag(null)
            setShow({ kind: 'all' })
            select({
              tier: 'spot',
              id: place.id,
              name: place.name,
              lng: place.lng,
              lat: place.lat,
            })
          }}
          onPickNew={(hit) => {
            setSearching(false)
            setForm({ geocoded: hit })
          }}
        />
      )}

      {pendingDelete && (
        <Toast
          message={`Deleted “${index.placesById.get(pendingDelete.placeId)?.name ?? 'that entry'}”`}
          actionLabel="Undo"
          onAction={undoDelete}
          onExpire={commitDelete}
        />
      )}

      {blocked && (
        <Toast
          message={READ_ONLY_MESSAGE}
          actionLabel="Sign in"
          onAction={() => {
            setBlocked(false)
            setSigningIn(true)
          }}
          duration={4000}
          onExpire={() => setBlocked(false)}
        />
      )}

      {mapTrouble && (
        <Toast
          message={
            mapTrouble === 'context-lost'
              ? 'The map restarted — your phone reclaimed it while you were away.'
              : 'The map background could not load. Your places are all still here.'
          }
          actionLabel="Reload the map"
          onAction={() => {
            setMapTrouble(null)
            setMapGeneration((n) => n + 1)
          }}
          duration={8000}
          onExpire={() => setMapTrouble(null)}
        />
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
    </div>
  )
}

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import type { AtlasPlace, AtlasVisit } from '@shared/types'
import MapGlobe from '@/components/MapGlobe'
import type { SelectedFeature } from '@/components/MapGlobe'
import BottomSheet from '@/components/BottomSheet'
import PlacePanel from '@/components/PlacePanel'
import PlaceForm from '@/components/PlaceForm'
import type { PlaceFormInitial } from '@/components/PlaceForm'
import TimelineScrubber from '@/components/TimelineScrubber'
import { useAtlas, ATLAS_KEY } from '@/hooks/useAtlas'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { UnauthorizedError, api } from '@/lib/api'
import ThemeToggle from '@/components/ThemeToggle'
import BulkImport from '@/components/BulkImport'
import TagFilter from '@/components/TagFilter'
import PlaceSearch from '@/components/PlaceSearch'
import { filterIndex, buildGeo } from '@/lib/atlas'
import Toast from '@/components/Toast'
import LoginDialog from '@/components/LoginDialog'
import { READ_ONLY_MESSAGE, canEdit } from '@/lib/access'
import type { Access } from '@/lib/access'
import { maybeShowOnThisDay } from '@/lib/notify'
import type { ResolvedTheme, ThemeChoice } from '@/lib/theme'
import {
  IconCompass,
  IconLock,
  IconPassport,
  IconPlus,
  IconKey,
  IconRoute,
  IconSearch,
  IconSpinner,
  IconTable,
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

export default function GlobeRoute({
  onLocked,
  theme,
  themeChoice,
  onCycleTheme,
  access,
  onSignedIn,
}: GlobeRouteProps) {
  const { index, geo, isLoading, error } = useAtlas()
  const isDesktop = useIsDesktop()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()

  const [selected, setSelected] = useState<SelectedFeature | null>(null)
  const [sheetHeight, setSheetHeight] = useState(0)
  const [timeCutoff, setTimeCutoff] = useState<number | null>(null)
  const [showArcs, setShowArcs] = useState(true)
  const [form, setForm] = useState<PlaceFormInitial | null>(null)
  const [importing, setImporting] = useState(false)
  const [tag, setTag] = useState<string | null>(null)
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
   * Wraps every action that writes.
   *
   * A visitor keeps the button and gets told why it did nothing, which is a far
   * better answer than a control that silently ignores them. It also means there
   * is exactly one place where "can this person write" is decided in this route.
   */
  const guard = useCallback(
    (action: () => void) => () => {
      if (!editable) {
        setBlocked(true)
        return
      }
      action()
    },
    [editable],
  )

  // A lapsed session should land on the passcode screen, not an error toast.
  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])

  // ?place=<id> and ?wish=<id> make a specific pin linkable, and survive a
  // reload — which is what lets the passport link straight into one memory.
  useEffect(() => {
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
  }, [index, searchParams, selected?.id])

  const select = useCallback(
    (feature: SelectedFeature | null) => {
      setSelected(feature)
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
      setPendingDelete((previous) => {
        if (previous) void api.deleteVisit(previous.id).catch(() => {})
        return visit
      })
      select(null)
    },
    [select],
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

  const closeSheet = useCallback(() => select(null), [select])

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
        setSearching(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // A tag that stops existing (its last entry deleted or retagged) must not leave
  // the globe filtered to nothing with no way back.
  useEffect(() => {
    if (tag && !knownTags.includes(tag)) setTag(null)
  }, [tag, knownTags])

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
  const view = useMemo(
    () => (index ? filterIndex(index, { tag, hideVisitIds: hidden }) : null),
    [index, tag, hidden],
  )
  // Rebuilt only when something is actually filtered; otherwise the cached geo
  // from the query is reused untouched.
  const viewGeo = useMemo(
    () => (view && view !== index ? buildGeo(view) : geo),
    [view, index, geo],
  )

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
        geo={viewGeo}
        selected={selected}
        onSelect={select}
        onLongPress={(lngLat) => setForm({ coordinate: lngLat })}
        timeCutoff={timeCutoff}
        showArcs={showArcs}
        bottomInset={sheetHeight}
        theme={theme}
      />

      {/* --- top bar ---
          On desktop the panel is a fixed slide-over on the right, so the
          controls shift left to stay reachable rather than hiding beneath it. */}
      <header
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 p-3 pt-safe px-safe transition-[padding] duration-300"
        style={{ paddingRight: isDesktop && selected ? PANEL_WIDTH : undefined }}
      >
        {/* Search sits on the icon row, at the same size as its neighbours on a
            phone and as a proper field once there is room for one. */}
        <div className="pointer-events-auto flex gap-2">
          <button
            onClick={() => setSearching(true)}
            aria-label="Search places"
            title="Search places — ⌘K"
            className={`${CHROME_BUTTON} text-ink-faint sm:w-auto sm:justify-start sm:gap-2.5 sm:px-3.5`}
          >
            <IconSearch size={24} />
            <span className="hidden truncate text-sm sm:inline">Search</span>
          </button>
        </div>

        <div className="pointer-events-auto flex gap-2">
          <ThemeToggle choice={themeChoice} onCycle={onCycleTheme} className={CHROME_BUTTON} />
          <button
            onClick={guard(() => setImporting(true))}
            aria-label="Import a spreadsheet"
            title={editable ? 'Import a spreadsheet' : READ_ONLY_MESSAGE}
            aria-disabled={!editable}
            className={`${CHROME_BUTTON} ${editable ? 'text-ink' : 'text-ink-faint/40'}`}
          >
            <IconTable size={25} />
          </button>
          <Link
            to="/passport"
            aria-label="Passport and stats"
            title="Passport"
            className={`${CHROME_BUTTON} text-ink`}
          >
            <IconPassport size={26} />
          </Link>
          {editable ? (
            <button
              onClick={async () => {
                await api.logout().catch(() => {})
                onLocked()
              }}
              aria-label="Lock the diary"
              title="Lock"
              className={`${CHROME_BUTTON} text-ink-faint`}
            >
              <IconLock size={26} />
            </button>
          ) : (
            /* For a visitor the same corner is the way *in*. */
            <button
              onClick={() => setSigningIn(true)}
              aria-label="Sign in to edit"
              title="Sign in to edit"
              className={`${CHROME_BUTTON} text-emerald`}
            >
              <IconKey size={26} />
            </button>
          )}
        </div>
      </header>

      {/* --- the wordmark ---
          Centred on its own row under the controls. It was previously crammed
          into the top-left corner competing with four buttons for width; the
          middle of the screen is where a title belongs and where there is room
          for the counts to sit under it. Tapping it clears the selection, the
          tag filter and the timeline — the way back to the whole globe. */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-16 z-20 flex justify-center px-3 px-safe transition-opacity duration-200 ${
          selected && !isDesktop ? 'opacity-0' : 'opacity-100'
        }`}
        style={{ paddingRight: isDesktop && selected ? PANEL_WIDTH : undefined }}
      >
        <button
          type="button"
          onClick={() => {
            select(null)
            setTag(null)
            setTimeCutoff(null)
          }}
          title="Back to the whole globe"
          className="glass pointer-events-auto rounded-xl px-4 py-2 text-center active:scale-[0.98]"
        >
          <h1 className="text-sm leading-tight font-semibold">myWorldDiary</h1>
          <p className="text-[11px] text-ink-faint">
            {view.payload.places.length} places · {view.chronological.length} visits
            {index.payload.wishes.length > 0 && ` · ${index.payload.wishes.length} wished`}
            {tag && ` · #${tag}`}
          </p>
        </button>
      </div>

      {/* --- empty state --- */}
      {isEmpty && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center px-8">
          <div className="glass pointer-events-auto max-w-xs rounded-2xl p-5 text-center">
            <div className="mx-auto grid h-11 w-11 place-items-center text-accent">
              <IconCompass size={40} />
            </div>
            {tag ? (
              <>
                <p className="mt-2 font-medium">Nothing tagged #{tag}</p>
                <p className="mt-1 text-sm text-ink-dim">
                  Clear the filter to see the whole globe again.
                </p>
                <button
                  onClick={() => setTag(null)}
                  className="mt-3 rounded-xl bg-accent/15 px-4 py-2 text-sm font-medium text-accent"
                >
                  Clear filter
                </button>
              </>
            ) : (
              <>
                <p className="mt-2 font-medium">Your diary is empty</p>
                <p className="mt-1 text-sm text-ink-dim">
                  Tap the <span className="text-accent">+</span> button to add the first place,
                  long-press anywhere on the globe to drop a pin, or use the import button above to
                  bring in a whole spreadsheet.
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {/* --- bottom controls: timeline + add button ---
          Sits above the home indicator via pb-safe, and hides while the sheet
          is open so it never floats over the panel content. */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-end gap-2 p-3 px-safe pb-safe transition-[opacity,padding] duration-300 ${
          selected && !isDesktop ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
        style={{ paddingRight: isDesktop && selected ? PANEL_WIDTH : undefined }}
      >
        {/* The journey-lines toggle lives down here with the timeline rather than
            up in the header: both are controls for what the *map* is showing, and
            five 48px buttons plus the title card overflowed a phone's width. */}
        <button
          onClick={() => setShowArcs((v) => !v)}
          aria-pressed={showArcs}
          aria-label="Toggle journey lines"
          title="Journey lines"
          className={`glass pointer-events-auto grid h-12 w-12 shrink-0 place-items-center rounded-xl active:scale-95 ${
            showArcs ? 'text-accent' : 'text-ink-faint'
          }`}
        >
          <IconRoute size={26} />
        </button>

        <TagFilter tags={tagCounts} active={tag} onChange={setTag} />

        {view.years.length >= 1 && (
          <div className="min-w-0 flex-1">
            <TimelineScrubber years={view.years} value={timeCutoff} onChange={setTimeCutoff} />
          </div>
        )}

        <button
          onClick={guard(() => setForm({}))}
          aria-label="Add a place"
          title={editable ? 'Add a place' : READ_ONLY_MESSAGE}
          aria-disabled={!editable}
          className={`pointer-events-auto grid h-16 w-16 shrink-0 place-items-center rounded-full text-void shadow-lg ring-2 ring-white/30 active:scale-95 ${
            editable ? 'bg-accent shadow-accent/30' : 'bg-ink-faint/40 shadow-none'
          }`}
        >
          <IconPlus size={32} />
        </button>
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
          onClose={() => setSearching(false)}
          onPickExisting={(place) => {
            setSearching(false)
            // Clearing the tag filter first, or the place you just searched for
            // could be filtered out of the very view you are being sent to.
            setTag(null)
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

      {signingIn && (
        <LoginDialog
          onUnlocked={() => {
            setSigningIn(false)
            onSignedIn()
          }}
          onClose={() => setSigningIn(false)}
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

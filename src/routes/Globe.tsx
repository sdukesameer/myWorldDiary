import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import type { AtlasVisit } from '@shared/types'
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

/** Width of the desktop slide-over (400px) plus its 1rem inset on each side. */
const PANEL_WIDTH = '432px'

export default function GlobeRoute({ onLocked }: { onLocked: () => void }) {
  const { index, geo, isLoading, error } = useAtlas()
  const isDesktop = useIsDesktop()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()

  const [selected, setSelected] = useState<SelectedFeature | null>(null)
  const [sheetHeight, setSheetHeight] = useState(0)
  const [timeCutoff, setTimeCutoff] = useState<number | null>(null)
  const [showArcs, setShowArcs] = useState(true)
  const [form, setForm] = useState<PlaceFormInitial | null>(null)

  // A lapsed session should land on the passcode screen, not an error toast.
  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])

  // ?place=<id> makes a specific memory linkable and survives a reload.
  useEffect(() => {
    if (!index) return
    const placeId = searchParams.get('place')
    if (!placeId || selected?.id === placeId) return
    const place = index.placesById.get(placeId)
    if (place) {
      setSelected({ tier: 'spot', id: place.id, name: place.name, lng: place.lng, lat: place.lat })
    }
  }, [index, searchParams, selected?.id])

  const select = useCallback(
    (feature: SelectedFeature | null) => {
      setSelected(feature)
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (feature?.tier === 'spot') next.set('place', feature.id)
          else next.delete('place')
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

  const onDeleteVisit = useCallback(
    async (visit: AtlasVisit) => {
      if (!window.confirm('Delete this entry? This cannot be undone.')) return
      try {
        await api.deleteVisit(visit.id)
        select(null)
        refresh()
      } catch (err) {
        if (err instanceof UnauthorizedError) onLocked()
      }
    },
    [refresh, select, onLocked],
  )

  const closeSheet = useCallback(() => select(null), [select])

  if (isLoading || !index || !geo) {
    return (
      <div className="grid min-h-dvh place-items-center bg-void">
        <div className="animate-pulse text-3xl" aria-label="Loading your diary">
          🌍
        </div>
      </div>
    )
  }

  const isEmpty = index.chronological.length === 0

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-void">
      <MapGlobe
        geo={geo}
        selected={selected}
        onSelect={select}
        onLongPress={(lngLat) => setForm({ coordinate: lngLat })}
        timeCutoff={timeCutoff}
        showArcs={showArcs}
        bottomInset={sheetHeight}
      />

      {/* --- top bar ---
          On desktop the panel is a fixed slide-over on the right, so the
          controls shift left to stay reachable rather than hiding beneath it. */}
      <header
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 p-3 pt-safe px-safe transition-[padding] duration-300"
        style={{ paddingRight: isDesktop && selected ? PANEL_WIDTH : undefined }}
      >
        <div className="glass pointer-events-auto rounded-xl px-3 py-2">
          <h1 className="text-sm leading-tight font-semibold">myWorldDiary</h1>
          <p className="text-[11px] text-ink-faint">
            {index.payload.places.length} places · {index.chronological.length} visits
          </p>
        </div>

        <div className="pointer-events-auto flex gap-1.5">
          <button
            onClick={() => setShowArcs((v) => !v)}
            aria-pressed={showArcs}
            aria-label="Toggle journey lines"
            title="Journey lines"
            className={`glass tap-target grid place-items-center rounded-xl px-3 ${
              showArcs ? 'text-accent' : 'text-ink-faint'
            }`}
          >
            ⤳
          </button>
          <Link
            to="/passport"
            aria-label="Passport and stats"
            title="Passport"
            className="glass tap-target grid place-items-center rounded-xl px-3"
          >
            🛂
          </Link>
          <button
            onClick={async () => {
              await api.logout().catch(() => {})
              onLocked()
            }}
            aria-label="Lock the diary"
            title="Lock"
            className="glass tap-target grid place-items-center rounded-xl px-3 text-ink-faint"
          >
            ⏻
          </button>
        </div>
      </header>

      {/* --- empty state --- */}
      {isEmpty && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center px-8">
          <div className="glass pointer-events-auto max-w-xs rounded-2xl p-5 text-center">
            <p className="text-2xl">🧭</p>
            <p className="mt-2 font-medium">Your diary is empty</p>
            <p className="mt-1 text-sm text-ink-dim">
              Tap <span className="text-accent">+</span> to add the first place — or long-press
              anywhere on the globe to drop a pin.
            </p>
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
        {index.years.length > 1 && (
          <div className="min-w-0 flex-1">
            <TimelineScrubber years={index.years} value={timeCutoff} onChange={setTimeCutoff} />
          </div>
        )}

        <button
          onClick={() => setForm({})}
          aria-label="Add a place"
          className="pointer-events-auto grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent text-2xl text-void shadow-lg shadow-accent/20 active:scale-95"
        >
          +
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
            onClose={closeSheet}
          />
        )}
      </BottomSheet>

      {form && (
        <PlaceForm
          initial={form}
          trips={index.payload.trips}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null)
            refresh()
          }}
        />
      )}
    </div>
  )
}

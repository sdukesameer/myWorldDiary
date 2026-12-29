import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import type { AtlasPlace, AtlasTrip, AtlasVisit } from '@shared/types'
import { MAX_PHOTO_BYTES } from '@shared/types'
import { ATLAS_KEY } from '@/hooks/useAtlas'
import type { AtlasIndex, HomeCity } from '@/lib/atlas'
import { formatVisitRange, homeCity, wishesNear } from '@/lib/atlas'
import { visitedCities } from '@/lib/cityGroups'
import { flagEmoji, formatKm, haversineKm } from '@/lib/geo'
import { ApiError, api } from '@/lib/api'
import {
  IconBookmark,
  IconCheck,
  IconChevronRight,
  IconPencil,
  IconPin,
  IconPlus,
  IconStar,
  IconSuitcase,
  IconSpinner,
  IconTrash,
  IconUpload,
  IconX,
} from '@/components/icons'
import type { SelectedFeature } from './MapGlobe'

interface PlacePanelProps {
  index: AtlasIndex
  selected: SelectedFeature
  onSelectFeature: (feature: SelectedFeature) => void
  onEditVisit: (visit: AtlasVisit) => void
  onDeleteVisit: (visit: AtlasVisit) => void
  /** Adds this place to, or removes it from, the wishlist. */
  onToggleWish: (place: AtlasPlace) => void
  /** Opens the add-place form pre-filled with a wished-for place. */
  onVisitWish: (place: AtlasPlace) => void
  /** Another visit to somewhere already in the diary, location pre-selected. */
  onAddEntry: (place: AtlasPlace) => void
  /** False for a read-only visitor: the buttons stay, inert and greyed. */
  editable?: boolean
  onClose: () => void
}

/**
 * Detail view for whatever is currently selected.
 *
 * A country shows the cities inside it, a city shows the places, and a place
 * shows the actual diary entries — so tapping down through the panel mirrors
 * pinching down through the globe's zoom tiers.
 */
export default function PlacePanel({
  index,
  selected,
  onSelectFeature,
  onEditVisit,
  onDeleteVisit,
  onToggleWish,
  onVisitWish,
  onAddEntry,
  editable = true,
  onClose,
}: PlacePanelProps) {
  // A wishlist pin: the id is the wish's, not the place's.
  if (selected.tier === 'wish') {
    const wish = index.payload.wishes.find((w) => w.id === selected.id)
    const place = wish ? index.placesById.get(wish.placeId) : undefined
    if (!wish || !place) return <Empty onClose={onClose} />
    return (
      <WishDetail
        place={place}
        note={wish.note}
        editable={editable}
        onVisit={() => onVisitWish(place)}
        onRemove={() => onToggleWish(place)}
        onClose={onClose}
      />
    )
  }

  if (selected.tier === 'spot') {
    const place = index.placesById.get(selected.id)
    if (!place) return <Empty onClose={onClose} />
    return (
      <SpotDetail
        // One instance per place: an upload still running for the last place must
        // not put its photo, or its error, on this one.
        key={place.id}
        place={place}
        visits={index.visitsByPlace.get(place.id) ?? []}
        trips={index.tripsById}
        home={homeCity(index)}
        nearbyWishes={wishesNear(index, { lng: place.lng, lat: place.lat }).filter(
          (w) => w.placeId !== place.id,
        )}
        onEditVisit={onEditVisit}
        onDeleteVisit={onDeleteVisit}
        onAddEntry={() => onAddEntry(place)}
        editable={editable}
        onClose={onClose}
      />
    )
  }

  return <GroupDetail index={index} selected={selected} onSelectFeature={onSelectFeature} onClose={onClose} />
}

function Empty({ onClose }: { onClose: () => void }) {
  return (
    <div className="p-6">
      <p className="text-ink-dim">That place is no longer in your diary.</p>
      <button onClick={onClose} className="mt-4 text-accent">
        Close
      </button>
    </div>
  )
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      onClick={onClose}
      aria-label="Close"
      className="absolute top-3 right-3 z-10 grid h-11 w-11 place-items-center rounded-full bg-void/70 text-ink backdrop-blur active:scale-95"
    >
      <IconX size={22} />
    </button>
  )
}

/**
 * Somewhere on the wishlist.
 *
 * The primary action is "I have been now", which opens the add-place form
 * pre-filled — promoting a wish to a memory should not mean searching for the
 * place a second time.
 */
function WishDetail({
  place,
  note,
  editable,
  onVisit,
  onRemove,
  onClose,
}: {
  place: AtlasPlace
  note: string | null
  editable: boolean
  onVisit: () => void
  onRemove: () => void
  onClose: () => void
}) {
  return (
    <div className="relative p-4 wrap-anywhere">
      <CloseButton onClose={onClose} />

      <header className="pr-12">
        <p className="flex items-center gap-1.5 text-xs text-violet">
          <IconBookmark size={14} />
          On the wishlist
        </p>
        <h2 className="mt-1 text-xl leading-tight font-semibold">{place.name}</h2>
        <p className="text-sm text-ink-dim">
          {[place.cityName, place.countryName].filter(Boolean).join(', ')}{' '}
          {flagEmoji(place.countryCode)}
        </p>
      </header>

      {note && <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap text-ink-dim">{note}</p>}

      <div className={`mt-4 flex gap-2 ${editable ? '' : 'hidden'}`}>
        <button
          onClick={onVisit}
          className="tap-target flex flex-1 items-center justify-center gap-2 rounded-xl bg-accent py-3 font-medium text-void"
        >
          <IconCheck size={19} />
          I have been now
        </button>
        <button
          onClick={onRemove}
          aria-label="Remove from the wishlist"
          title="Remove from the wishlist"
          className="tap-target grid w-12 place-items-center rounded-xl bg-raise text-rose/80 active:bg-raise-strong"
        >
          <IconTrash size={19} />
        </button>
      </div>
    </div>
  )
}

function SpotDetail({
  place,
  visits,
  trips,
  home,
  nearbyWishes,
  onEditVisit,
  onDeleteVisit,
  onAddEntry,
  editable,
  onClose,
}: {
  place: AtlasPlace
  visits: AtlasVisit[]
  trips: Map<string, AtlasTrip>
  /** Inferred from the data — the city you return to most. */
  home: HomeCity | null
  nearbyWishes: { placeId: string; wishId: string; name: string; km: number }[]
  onEditVisit: (v: AtlasVisit) => void
  onDeleteVisit: (v: AtlasVisit) => void
  onAddEntry: () => void
  editable: boolean
  onClose: () => void
}) {
  const [photo, setPhoto] = useState(place.photoUrl)
  const [attribution, setAttribution] = useState(place.photoAttribution)
  const [photoFailed, setPhotoFailed] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  /** Set once a photo is removed here, so the refetch does not look up another in its place. */
  const removedRef = useRef(false)
  const queryClient = useQueryClient()

  /**
   * Puts your own photo on a place.
   *
   * Optimistic: the local preview swaps to the chosen file immediately via an
   * object URL, because on a phone a 4MB upload takes long enough that a panel
   * which does not visibly react reads as broken.
   */
  const onPickFile = useCallback(
    async (file: File | null) => {
      if (!file) return
      if (file.size > MAX_PHOTO_BYTES) {
        setUploadError(`That image is over ${MAX_PHOTO_BYTES / 1024 / 1024}MB.`)
        return
      }
      setUploadError(null)
      setUploading(true)
      const preview = URL.createObjectURL(file)
      setPhoto(preview)
      setPhotoFailed(false)
      setAttribution(null)
      try {
        const result = await api.uploadPhoto(place.id, file)
        setPhoto(result.photoUrl)
        // Or reopening this place would bring the replaced photo back.
        void queryClient.invalidateQueries({ queryKey: ATLAS_KEY })
      } catch (err) {
        setPhoto(place.photoUrl)
        setUploadError(err instanceof ApiError ? err.message : 'That upload did not work.')
      } finally {
        URL.revokeObjectURL(preview)
        setUploading(false)
      }
    },
    [place.id, place.photoUrl, queryClient],
  )

  const onRemovePhoto = useCallback(async () => {
    setUploadError(null)
    setUploading(true)
    try {
      await api.removePhoto(place.id)
      removedRef.current = true
      setPhoto(null)
      setAttribution(null)
      void queryClient.invalidateQueries({ queryKey: ATLAS_KEY })
    } catch (err) {
      setUploadError(err instanceof ApiError ? err.message : 'Could not remove that photo.')
    } finally {
      setUploading(false)
    }
  }, [place.id, queryClient])

  // A refetch that brings a different photo replaces the one on screen.
  const [saved, setSaved] = useState({ url: place.photoUrl, by: place.photoAttribution })
  if (saved.url !== place.photoUrl || saved.by !== place.photoAttribution) {
    setSaved({ url: place.photoUrl, by: place.photoAttribution })
    setPhoto(place.photoUrl)
    setAttribution(place.photoAttribution)
    setPhotoFailed(false)
  }

  // Resolve a photo the first time a place is opened, then it is cached
  // server-side forever. Only the URL is ever stored — never the image itself.
  useEffect(() => {
    if (place.photoUrl || removedRef.current) return

    let cancelled = false
    api
      .findPhoto({ placeId: place.id })
      .then((result) => {
        if (cancelled) return
        setPhoto(result.photoUrl)
        setAttribution(result.photoAttribution)
      })
      .catch(() => {
        /* a missing photo is not worth surfacing as an error */
      })
    return () => {
      cancelled = true
    }
  }, [place.id, place.photoUrl, place.photoAttribution])

  const ordered = useMemo(
    () => [...visits].sort((a, b) => b.visitedOn.localeCompare(a.visitedOn)),
    [visits],
  )

  const fromHome = useMemo(
    () =>
      home ? haversineKm({ lng: home.lng, lat: home.lat }, { lng: place.lng, lat: place.lat }) : null,
    [home, place.lng, place.lat],
  )

  return (
    <div className="relative wrap-anywhere">
      <CloseButton onClose={onClose} />

      <div className="relative h-44 w-full overflow-hidden bg-slate-veil md:h-52">
        {photo && !photoFailed ? (
          <img
            src={photo}
            alt={place.name}
            className="h-full w-full object-cover"
            loading="lazy"
            onError={() => setPhotoFailed(true)}
          />
        ) : (
          <div className="grid h-full w-full place-items-center bg-gradient-to-br from-slate-veil to-deep text-4xl">
            {flagEmoji(place.countryCode)}
          </div>
        )}

        {/* Before the photo buttons, so it does not lie on top of them and take
            their taps. The right padding keeps a long name clear of them. */}
        <div
          className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-deep to-transparent p-4 pt-10 ${editable ? 'pr-40' : ''}`}
        >
          <h2 title={place.name} className="line-clamp-3 text-xl leading-tight font-semibold">
            {place.name}
          </h2>
          <p className="line-clamp-2 text-sm text-ink-dim">
            {[place.cityName, place.countryName].filter(Boolean).join(', ')}{' '}
            {flagEmoji(place.countryCode)}
          </p>
        </div>

        {/* --- your own photo ---
            Wikimedia can find the Taj Mahal and will never find the picture you
            took of it. This is the only photo path that stores bytes rather than
            a URL, which is why it is the one that makes a place *yours*. */}
        {editable && (
          <div className="absolute right-2 bottom-2 flex items-center gap-1.5">
            {photo && !photoFailed && (
              <button
                onClick={onRemovePhoto}
                disabled={uploading}
                aria-label="Remove this photo"
                title="Remove this photo"
                className="glass grid h-9 w-9 place-items-center rounded-lg text-ink-dim active:scale-95 disabled:opacity-50"
              >
                <IconTrash size={16} />
              </button>
            )}
            <button
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              aria-label={photo ? 'Replace this photo' : 'Add your own photo'}
              title={photo ? 'Replace this photo' : 'Add your own photo'}
              className="glass flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium active:scale-95 disabled:opacity-50"
            >
              {uploading ? <IconSpinner size={15} /> : <IconUpload size={15} />}
              {uploading ? 'Uploading…' : photo ? 'Replace' : 'Add photo'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null
                // Cleared so choosing the same file twice still fires onChange.
                e.target.value = ''
                void onPickFile(file)
              }}
            />
          </div>
        )}

        {uploadError && (
          <p
            role="alert"
            className="absolute top-3 right-16 left-3 rounded-lg bg-rose/90 px-2.5 py-1.5 text-xs text-white"
          >
            {uploadError}
          </p>
        )}
      </div>

      {attribution && photo && !photoFailed && (
        <p className="px-4 pt-1.5 text-[11px] text-ink-faint">{attribution}</p>
      )}

      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <p className="text-xs text-ink-faint">
            {ordered.length === 1 ? '1 visit' : `${ordered.length} visits`}
          </p>
          {/* Distance from the city you come back to most. Skipped when this *is*
              that city, where "3 km from Jaipur" says nothing. */}
          {home && fromHome !== null && fromHome > 25 && (
            <p className="text-xs text-ink-faint">
              · {formatKm(fromHome)} from {home.name}
            </p>
          )}
        </div>

        {/* The near miss. Worth surfacing precisely because you cannot act on it
            from a list — you only ever notice it standing next to the place. */}
        {nearbyWishes.length > 0 && (
          <div className="rounded-xl border border-violet/25 bg-violet/5 p-3">
            <p className="flex items-center gap-1.5 text-[11px] text-violet">
              <IconBookmark size={13} />
              On your wishlist, nearby
            </p>
            <ul className="mt-1.5 space-y-1">
              {nearbyWishes.slice(0, 3).map((w) => (
                <li key={w.wishId} className="text-sm">
                  You were <span className="font-medium">{formatKm(w.km)}</span> from{' '}
                  <Link
                    to={`/?wish=${w.wishId}`}
                    className="font-medium text-violet underline-offset-2 hover:underline"
                  >
                    {w.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* --- another visit here ---
            Somewhere you have been twice you will go a third time, and searching
            for a place already on the screen to record it is absurd. The location
            is already known, so this skips straight to the date. */}
        {editable && (
          <button
            onClick={onAddEntry}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-accent/40 py-3 font-medium text-accent active:bg-accent/10"
          >
            <IconPlus size={19} />
            Add entry
          </button>
        )}

        {ordered.map((visit) => (
          <article key={visit.id} className="rounded-xl bg-void/40 p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-gold">{formatVisitRange(visit)}</p>
                {visit.title && <p className="mt-0.5 font-medium">{visit.title}</p>}
              </div>
              {visit.rating ? (
                <span
                  className="flex shrink-0 gap-0.5 text-gold"
                  role="img"
                  aria-label={`Rated ${visit.rating} out of 5`}
                >
                  {Array.from({ length: visit.rating }, (_, i) => (
                    <IconStar key={i} size={16} filled />
                  ))}
                </span>
              ) : null}
            </div>

            {visit.notes && (
              <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-ink-dim">
                {visit.notes}
              </p>
            )}

            {/* Which journey this belonged to, so ten Delhi entries read as one
                trip rather than ten unrelated days. */}
            {visit.tripId && trips.get(visit.tripId) && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-ink-faint">
                <IconSuitcase size={15} />
                {trips.get(visit.tripId)!.title}
              </p>
            )}

            {visit.tags.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {visit.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {editable && (
              <div className="mt-3 flex gap-2">
                <button
                  onClick={() => onEditVisit(visit)}
                  className="tap-target flex items-center gap-1.5 rounded-lg bg-raise px-3 text-sm text-ink-dim active:bg-raise-strong"
                >
                  <IconPencil size={17} />
                  Edit
                </button>
                <button
                  onClick={() => onDeleteVisit(visit)}
                  className="tap-target flex items-center gap-1.5 rounded-lg px-3 text-sm text-rose/80 active:bg-rose/10"
                >
                  <IconTrash size={17} />
                  Delete
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  )
}

function GroupDetail({
  index,
  selected,
  onSelectFeature,
  onClose,
}: {
  index: AtlasIndex
  selected: SelectedFeature
  onSelectFeature: (f: SelectedFeature) => void
  onClose: () => void
}) {
  // "country:IN" / "city:<city group key>", whose key also starts with the country
  const [, ...rest] = selected.id.split(':')
  const countryCode = rest[0] ?? null
  const cityKey = selected.tier === 'city' ? rest.join(':') : null

  const places = useMemo(() => {
    const cityOf = cityKey === null ? null : visitedCities(index)
    return index.payload.places
      .filter((p) => {
        if (cityOf ? cityOf.get(p.id)?.key !== cityKey : p.countryCode !== countryCode) return false
        return (index.visitsByPlace.get(p.id)?.length ?? 0) > 0
      })
      .sort((a, b) => {
        const av = index.visitsByPlace.get(a.id)?.[0]?.visitedOn ?? ''
        const bv = index.visitsByPlace.get(b.id)?.[0]?.visitedOn ?? ''
        return bv.localeCompare(av)
      })
  }, [index, countryCode, cityKey])

  const visitCount = places.reduce((n, p) => n + (index.visitsByPlace.get(p.id)?.length ?? 0), 0)

  return (
    <div className="relative p-4">
      <CloseButton onClose={onClose} />

      <header className="pr-12">
        <h2 className="text-xl font-semibold">
          {flagEmoji(countryCode)} {selected.name}
        </h2>
        <p className="text-sm text-ink-dim">
          {places.length === 1 ? '1 place' : `${places.length} places`} ·{' '}
          {visitCount === 1 ? '1 visit' : `${visitCount} visits`}
        </p>
      </header>

      <ul className="mt-4 space-y-2">
        {places.map((place) => {
          const visits = index.visitsByPlace.get(place.id) ?? []
          const latest = [...visits].sort((a, b) => b.visitedOn.localeCompare(a.visitedOn))[0]
          return (
            <li key={place.id}>
              <button
                onClick={() =>
                  onSelectFeature({
                    tier: 'spot',
                    id: place.id,
                    name: place.name,
                    lng: place.lng,
                    lat: place.lat,
                  })
                }
                className="flex w-full items-center gap-3 rounded-xl bg-void/40 p-3 text-left active:bg-void/70"
              >
                {place.photoUrl ? (
                  <img
                    src={place.photoUrl}
                    alt=""
                    className="h-12 w-12 shrink-0 rounded-lg object-cover"
                    loading="lazy"
                  />
                ) : (
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-slate-veil text-ink-dim">
                    <IconPin size={22} />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{place.name}</span>
                  <span className="block text-sm text-ink-faint">
                    {latest ? formatVisitRange(latest) : ''}
                    {visits.length > 1 ? ` · ${visits.length} visits` : ''}
                  </span>
                </span>
                <span className="shrink-0 text-ink-faint">
                  <IconChevronRight size={20} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

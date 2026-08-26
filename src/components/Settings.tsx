import { useState } from 'react'
import type { AtlasPin, AtlasPlace, AtlasTrip, AtlasVisit, GeocodeResult, PinIcon } from '@shared/types'
import type { AtlasIndex } from '@/lib/atlas'
import { ApiError, api } from '@/lib/api'
import { describeBackfill, tagsFromOsm } from '@/lib/osmTags'
import { colourForGroup, groupVisits } from '@/lib/grouping'
import { findDuplicates } from '@/lib/duplicates'
import type { VisitGroup } from '@/lib/grouping'
import { formatVisitDate } from '@/lib/atlas'
import ImportReview from '@/components/ImportReview'
import ThemeToggle from '@/components/ThemeToggle'
import type { ThemeChoice } from '@/lib/theme'
import { themeLabel } from '@/lib/theme'
import {
  disableOnThisDay,
  enableOnThisDay,
  notificationPermission,
  onThisDayEnabled,
} from '@/lib/notify'
import {
  IconBell,
  IconCheck,
  IconChevronLeft,
  IconHeart,
  IconHome,
  IconDownload,
  IconPencil,
  IconPin,
  IconPlus,
  IconSpinner,
  IconSearch,
  IconSpinner as IconSpin,
  IconStar,
  IconSuitcase,
  IconTag,
  IconTrash,
  IconUpload,
  IconWork,
  IconX,
} from '@/components/icons'

interface SettingsProps {
  index: AtlasIndex
  themeChoice: ThemeChoice
  onCycleTheme: () => void
  /** Refetches the atlas after anything here changes it. */
  onChanged: () => void
  onClose: () => void
}

/**
 * Everything that is configuration rather than content.
 *
 * The Takeout import, the backups and the trip list all used to live inside the
 * passport, between the statistics and the album — which meant scrolling past
 * "restore a backup" to look at photographs. They are settings: rarely touched,
 * and better behind one gear than in the middle of the thing you opened to read.
 */
export default function Settings({
  index,
  themeChoice,
  onCycleTheme,
  onChanged,
  onClose,
}: SettingsProps) {
  const [takeout, setTakeout] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [remind, setRemind] = useState(onThisDayEnabled())

  async function toggleReminders() {
    if (remind) {
      disableOnThisDay()
      setRemind(false)
      setNotice(null)
      return
    }
    const ok = await enableOnThisDay()
    setRemind(ok)
    if (!ok) {
      setError(
        notificationPermission() === 'denied'
          ? 'Notifications are blocked for this site. Allow them in your browser settings, then try again.'
          : 'This browser will not allow notifications here.',
      )
    }
  }

  async function undo(kind: 'csv' | 'takeout') {
    const label = kind === 'csv' ? 'a CSV import' : 'a Takeout import'
    if (!window.confirm(`Remove every entry that came from ${label}? This cannot be undone.`)) return

    setBusy(kind)
    setError(null)
    setNotice(null)
    try {
      if (kind === 'csv') {
        const { deletedVisits } = await api.undoBulkImport()
        setNotice(`Removed ${deletedVisits} imported ${deletedVisits === 1 ? 'entry' : 'entries'}.`)
      } else {
        await fetch('/api/import/takeout', { method: 'DELETE', credentials: 'same-origin' })
        setNotice('Removed the entries that came from Takeout.')
      }
      onChanged()
    } catch {
      setError('That did not work. Nothing was changed.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-void/80 backdrop-blur-sm md:items-center">
      <div className="surface flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl md:max-w-lg md:rounded-2xl">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-dim active:bg-raise"
          >
            <IconX size={22} />
          </button>
          <h2 className="min-w-0 truncate font-semibold">Settings</h2>
          <span className="w-10 shrink-0" />
        </header>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-4 pb-safe">
          {/* --- appearance --- */}
          <section>
            <h3 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Appearance</h3>
            <div className="flex items-center justify-between rounded-xl bg-slate-veil/60 p-3.5">
              <span>
                <span className="block font-medium">Theme</span>
                <span className="text-sm text-ink-faint">{themeLabel(themeChoice)}</span>
              </span>
              <ThemeToggle choice={themeChoice} onCycle={onCycleTheme} className="h-11 w-11" />
            </div>
          </section>

          {/* --- reminders --- */}
          <section>
            <h3 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Reminders</h3>
            <button
              onClick={toggleReminders}
              aria-pressed={remind}
              className="flex w-full items-center gap-3 rounded-xl bg-slate-veil/60 p-3.5 text-left active:bg-slate-veil"
            >
              <span className={remind ? 'text-accent' : 'text-ink-faint'}>
                <IconBell size={22} filled={remind} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">On this day</span>
                <span className="block text-sm leading-snug text-ink-faint">
                  {remind
                    ? 'On when you open the app, once a day, if something happened on this date before.'
                    : 'Get a reminder when today is the anniversary of somewhere you went.'}
                </span>
              </span>
              <span
                className={`grid h-6 w-11 shrink-0 items-center rounded-full px-0.5 transition-colors ${
                  remind ? 'bg-accent' : 'bg-raise-strong'
                }`}
              >
                <span
                  className={`h-5 w-5 rounded-full bg-white transition-transform ${
                    remind ? 'translate-x-5' : ''
                  }`}
                />
              </span>
            </button>
            <p className="mt-1.5 px-1 text-[11px] leading-relaxed text-ink-faint">
              This fires when you open the app, not while it is closed — a reminder that
              arrives unprompted needs an always-on push server, and this app deliberately
              has none.
            </p>
          </section>

          {/* --- your places --- */}
          <section>
            <h3 className="mb-2 flex items-center gap-2 text-xs tracking-wide text-ink-faint uppercase">
              <IconHome size={15} />
              Home and your places
            </h3>
            <PinManager pins={index.payload.pins} onChanged={onChanged} onError={setError} />
            <p className="mt-1.5 px-1 text-[11px] leading-relaxed text-ink-faint">
              The one marked home is the origin for every distance — "4,133 km from
              here" — and for the per-trip totals, which measure each journey out and
              back rather than pretending you flew from one trip straight into the next.
              Without one, the city with the most entries is used as a guess.
            </p>
          </section>

          {/* --- trips --- */}
          {index.tripsById.size > 0 && (
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-xs tracking-wide text-ink-faint uppercase">
                <IconSuitcase size={15} />
                Trips
              </h3>
              <ul className="space-y-1.5">
                {[...index.tripsById.values()].map((trip) => (
                  <TripRow
                    key={trip.id}
                    trip={trip}
                    index={index}
                    visitCount={index.visitsByTrip.get(trip.id)?.length ?? 0}
                    onChanged={onChanged}
                    onError={setError}
                  />
                ))}
              </ul>
              <p className="mt-1.5 px-1 text-[11px] leading-relaxed text-ink-faint">
                Deleting a trip keeps its entries — they simply stop being grouped. Rename
                one to fix a typo rather than recreating it, and use the tag button to
                choose exactly which entries belong to it.
              </p>
            </section>
          )}

          {/* --- tidying up ---
              Two one-off jobs that only make sense on a diary that already has
              history in it. Both are additive: neither can remove anything. */}
          <section>
            <h3 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Tidy up</h3>
            <div className="space-y-2">
              <GroupIntoTrips
                index={index}
                onChanged={onChanged}
                onError={setError}
                onNotice={setNotice}
              />
              <BackfillTags
                index={index}
                onChanged={onChanged}
                onError={setError}
                onNotice={setNotice}
              />
              <FindDuplicates
                index={index}
                onChanged={onChanged}
                onError={setError}
                onNotice={setNotice}
              />
            </div>
          </section>

          {/* --- data --- */}
          <section>
            <h3 className="mb-2 text-xs tracking-wide text-ink-faint uppercase">Your data</h3>
            <div className="space-y-2">
              <button
                onClick={() => setTakeout(true)}
                className="flex w-full items-center gap-3 rounded-xl bg-slate-veil/60 p-3.5 text-left active:bg-slate-veil"
              >
                <span className="shrink-0 text-accent">
                  <IconUpload size={22} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Import from Google Takeout</span>
                  <span className="block text-sm leading-snug text-ink-faint">
                    Backfill years of travel from your photos' location data
                  </span>
                </span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <a
                  href={api.exportUrl('json')}
                  download
                  className="flex items-center justify-center gap-2 rounded-xl bg-slate-veil/60 p-3.5 text-center text-sm active:bg-slate-veil"
                >
                  <IconDownload size={18} />
                  Backup (.json)
                </a>
                <a
                  href={api.exportUrl('geojson')}
                  download
                  className="flex items-center justify-center gap-2 rounded-xl bg-slate-veil/60 p-3.5 text-center text-sm active:bg-slate-veil"
                >
                  <IconDownload size={18} />
                  Export (.geojson)
                </a>
              </div>
              <p className="px-1 text-[11px] leading-relaxed text-ink-faint">
                Your travel history is yours. The JSON backup restores everything including
                your wishlist; the GeoJSON opens in any mapping tool.
              </p>

              <div className="mt-3 space-y-1.5 rounded-xl border border-rose/20 p-3">
                <p className="text-xs tracking-wide text-rose/90 uppercase">Undo an import</p>
                <button
                  onClick={() => undo('csv')}
                  disabled={busy !== null}
                  className="flex w-full items-center gap-2 py-1.5 text-left text-sm text-rose/80 disabled:opacity-40"
                >
                  {busy === 'csv' ? <IconSpinner size={16} /> : <IconTrash size={16} />}
                  Remove everything a CSV import added
                </button>
                <button
                  onClick={() => undo('takeout')}
                  disabled={busy !== null}
                  className="flex w-full items-center gap-2 py-1.5 text-left text-sm text-rose/80 disabled:opacity-40"
                >
                  {busy === 'takeout' ? <IconSpinner size={16} /> : <IconTrash size={16} />}
                  Remove everything Takeout added
                </button>
              </div>
            </div>
          </section>

          {notice && (
            <p className="flex items-center gap-2 text-sm text-emerald">
              <IconCheck size={17} />
              {notice}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm leading-relaxed text-rose">
              {error}
            </p>
          )}
        </div>
      </div>

      {takeout && (
        <ImportReview
          onClose={() => setTakeout(false)}
          onImported={onChanged}
        />
      )}
    </div>
  )
}

/** One trip, renameable in place and deletable. */
function TripRow({
  trip,
  index,
  visitCount,
  onChanged,
  onError,
}: {
  trip: AtlasTrip
  index: AtlasIndex
  visitCount: number
  onChanged: () => void
  onError: (message: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(trip.title)
  const [busy, setBusy] = useState(false)
  const [showMembers, setShowMembers] = useState(false)

  async function save() {
    const next = title.trim()
    if (!next || next === trip.title) {
      setEditing(false)
      setTitle(trip.title)
      return
    }
    setBusy(true)
    try {
      // startDate and endDate are sent back unchanged: the endpoint replaces the
      // whole row, so omitting them would silently clear them.
      await api.updateTrip(trip.id, {
        title: next,
        startDate: trip.startDate,
        endDate: trip.endDate,
        notes: trip.notes,
        color: trip.color,
      })
      setEditing(false)
      onChanged()
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Could not rename that trip.')
      setTitle(trip.title)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (
      !window.confirm(
        `Delete the trip "${trip.title}"? Its ${visitCount} ${
          visitCount === 1 ? 'entry' : 'entries'
        } stay in your diary, ungrouped.`,
      )
    ) {
      return
    }
    setBusy(true)
    try {
      await api.deleteTrip(trip.id)
      onChanged()
    } catch {
      onError('Could not delete that trip.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="rounded-xl bg-slate-veil/60">
      <div className="flex items-center gap-2 p-2.5">
      {editing ? (
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            if (e.key === 'Escape') {
              setTitle(trip.title)
              setEditing(false)
            }
          }}
          onBlur={save}
          autoFocus
          aria-label="Trip name"
          className="field field-sm min-w-0 flex-1"
        />
      ) : (
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{trip.title}</span>
          <span className="block text-[12px] text-ink-faint">
            {visitCount} {visitCount === 1 ? 'entry' : 'entries'}
            {trip.startDate ? ` · from ${trip.startDate}` : ''}
          </span>
        </span>
      )}

      {busy ? (
        <span className="grid h-9 w-9 place-items-center text-ink-faint">
          <IconSpinner size={17} />
        </span>
      ) : (
        <>
          <button
            onClick={() => (editing ? save() : setEditing(true))}
            aria-label={editing ? `Save the name of ${trip.title}` : `Rename ${trip.title}`}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink-dim active:bg-raise-strong"
          >
            {editing ? <IconCheck size={18} /> : <IconPencil size={17} />}
          </button>
          <button
            onClick={() => setShowMembers((v) => !v)}
            aria-expanded={showMembers}
            aria-label={`Choose which entries are in ${trip.title}`}
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg active:bg-raise-strong ${
              showMembers ? 'text-accent' : 'text-ink-dim'
            }`}
          >
            <IconTag size={17} />
          </button>
          <button
            onClick={remove}
            aria-label={`Delete the trip ${trip.title}`}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-rose/80 active:bg-rose/15"
          >
            <IconTrash size={17} />
          </button>
        </>
      )}
      </div>

      {showMembers && (
        <TripMembers
          trip={trip}
          index={index}
          onChanged={onChanged}
          onError={onError}
          onDone={() => setShowMembers(false)}
        />
      )}
    </li>
  )
}

/**
 * Which entries are in a trip: untick to take one out, search to put one in.
 *
 * Changes are staged rather than sent per tick. Taking five places out of a trip is
 * one decision, and it costs one request here instead of five — and until you press
 * Save nothing has happened, so a mis-tap is free.
 *
 * Removing an entry from a trip never deletes it. It goes back to being ungrouped,
 * which is why the wording is "not in this trip" rather than anything more final.
 */
function TripMembers({
  trip,
  index,
  onChanged,
  onError,
  onDone,
}: {
  trip: AtlasTrip
  index: AtlasIndex
  onChanged: () => void
  onError: (message: string) => void
  onDone: () => void
}) {
  const [removing, setRemoving] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)

  const members = index.visitsByTrip.get(trip.id) ?? []

  /**
   * Entries not in this trip that match what you typed.
   *
   * Capped at eight: this is a picker, not a second copy of the passport, and a
   * list long enough to scroll inside a settings row is a list you cannot use.
   */
  const needle = query.trim().toLowerCase()
  const candidates = needle
    ? index.chronological
        .filter((v) => v.tripId !== trip.id && !adding.has(v.id))
        .filter((v) =>
          [v.place.name, v.place.cityName, v.place.countryName, v.visitedOn]
            .filter(Boolean)
            .some((field) => String(field).toLowerCase().includes(needle)),
        )
        .slice(0, 8)
    : []

  const staged = [...adding]
    .map((id) => index.visitsById.get(id))
    .filter((v): v is AtlasVisit => Boolean(v))

  const dirty = removing.size > 0 || adding.size > 0

  function toggleRemove(id: string) {
    setRemoving((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function save() {
    if (!dirty || busy) return
    setBusy(true)
    try {
      // Two requests at most, whatever the size of the change.
      if (removing.size) await api.patchVisits([...removing], { tripId: null })
      if (adding.size) await api.patchVisits([...adding], { tripId: trip.id })
      setRemoving(new Set())
      setAdding(new Set())
      setQuery('')
      onChanged()
      onDone()
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Could not change that trip.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 border-t border-line-soft p-2.5">
      {/* --- add --- */}
      <div>
        <label className="relative block">
          <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-faint">
            <IconSearch size={16} />
          </span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your entries to add one"
            aria-label={`Search entries to add to ${trip.title}`}
            className="field field-sm w-full pl-8"
          />
        </label>

        {needle && (
          <ul className="mt-1.5 space-y-1">
            {candidates.length === 0 && (
              <li className="px-1 py-1 text-[12px] text-ink-faint">
                Nothing else matches “{query.trim()}”.
              </li>
            )}
            {candidates.map((v) => (
              <li key={v.id}>
                <button
                  onClick={() => setAdding((prev) => new Set(prev).add(v.id))}
                  className="flex w-full items-center gap-2 rounded-lg bg-raise p-2 text-left active:bg-raise-strong"
                >
                  <span className="shrink-0 text-accent">
                    <IconPlus size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{v.place.name}</span>
                    <span className="block text-[11px] text-ink-faint">
                      {formatVisitDate(v.visitedOn, v.precision)}
                      {v.tripId ? ' · moving out of another trip' : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {staged.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {staged.map((v) => (
              <button
                key={v.id}
                onClick={() =>
                  setAdding((prev) => {
                    const next = new Set(prev)
                    next.delete(v.id)
                    return next
                  })
                }
                className="flex items-center gap-1 rounded-full bg-accent/15 px-2 py-1 text-[11px] text-accent"
              >
                {index.placesById.get(v.placeId)?.name ?? 'entry'}
                <IconX size={12} />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* --- current members --- */}
      {members.length > 0 && (
        <ul className="space-y-1">
          {members.map((v) => {
            const out = removing.has(v.id)
            return (
              <li key={v.id}>
                <button
                  onClick={() => toggleRemove(v.id)}
                  aria-pressed={!out}
                  className={`flex w-full items-center gap-2.5 rounded-lg p-2 text-left active:bg-raise-strong ${
                    out ? 'opacity-45' : 'bg-raise'
                  }`}
                >
                  <span
                    aria-hidden
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded border ${
                      out ? 'border-line-soft text-transparent' : 'border-accent bg-accent text-void'
                    }`}
                  >
                    <IconCheck size={13} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{v.place.name}</span>
                    <span className="block text-[11px] text-ink-faint">
                      {formatVisitDate(v.visitedOn, v.precision)}
                      {out ? ' · will leave this trip' : ''}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {dirty && (
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-[11px] text-ink-faint">
            {removing.size > 0 && `${removing.size} leaving`}
            {removing.size > 0 && adding.size > 0 && ' · '}
            {adding.size > 0 && `${adding.size} joining`}
          </p>
          <button
            onClick={() => {
              setRemoving(new Set())
              setAdding(new Set())
            }}
            disabled={busy}
            className="rounded-lg px-2.5 py-1.5 text-[12px] text-ink-dim active:bg-raise disabled:opacity-40"
          >
            Discard
          </button>
          <button
            onClick={save}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[12px] font-medium text-void disabled:opacity-40"
          >
            {busy && <IconSpin size={13} />}
            Save
          </button>
        </div>
      )}
    </div>
  )
}

/** The marks a pin can wear, with something to show in the picker. */
const PIN_ICONS: { value: PinIcon; label: string; render: (size: number) => React.ReactNode }[] = [
  { value: 'home', label: 'Home', render: (s) => <IconHome size={s} /> },
  { value: 'work', label: 'Work', render: (s) => <IconWork size={s} /> },
  { value: 'star', label: 'Favourite', render: (s) => <IconStar size={s} /> },
  { value: 'heart', label: 'Loved', render: (s) => <IconHeart size={s} /> },
  { value: 'pin', label: 'Just a pin', render: (s) => <IconPin size={s} /> },
]

/**
 * Home, the office, anywhere you want on the map under your own name.
 *
 * The location comes from the same geocoder the rest of the app uses, but the
 * *label* is yours: "Office" rather than "Tower B, DLF Cyber City". That is the
 * whole reason these are a separate table from visited places — a visited place is
 * named by the world, and one of these is named by you.
 */
function PinManager({
  pins,
  onChanged,
  onError,
}: {
  pins: AtlasPin[]
  onChanged: () => void
  onError: (message: string) => void
}) {
  const [adding, setAdding] = useState(false)
  const [label, setLabel] = useState('')
  const [icon, setIcon] = useState<PinIcon>('home')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<GeocodeResult[]>([])
  const [chosen, setChosen] = useState<GeocodeResult | null>(null)
  const [searching, setSearching] = useState(false)
  const [busy, setBusy] = useState(false)

  // The first pin anyone adds is almost certainly home, so it is offered as such.
  const willBeHome = !pins.some((p) => p.isHome)

  async function search() {
    const q = query.trim()
    if (q.length < 2) return
    setSearching(true)
    try {
      const { results: found } = await api.geocode(q)
      setResults(found)
    } catch {
      onError('Could not search for that place.')
    } finally {
      setSearching(false)
    }
  }

  async function save() {
    if (!chosen || !label.trim() || busy) return
    setBusy(true)
    try {
      await api.createPin({
        label: label.trim(),
        icon,
        lat: chosen.lat,
        lng: chosen.lng,
        cityName: chosen.cityName,
        countryCode: chosen.countryCode,
        countryName: chosen.countryName,
        isHome: willBeHome || icon === 'home',
      })
      setAdding(false)
      setLabel('')
      setChosen(null)
      setQuery('')
      setResults([])
      onChanged()
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Could not save that place.')
    } finally {
      setBusy(false)
    }
  }

  async function makeHome(pin: AtlasPin) {
    try {
      await api.updatePin(pin.id, { ...pin, isHome: true })
      onChanged()
    } catch {
      onError('Could not set that as home.')
    }
  }

  async function remove(pin: AtlasPin) {
    if (!window.confirm(`Remove "${pin.label}" from the map?`)) return
    try {
      await api.deletePin(pin.id)
      onChanged()
    } catch {
      onError('Could not remove that place.')
    }
  }

  return (
    <div className="space-y-2">
      {pins.length > 0 && (
        <ul className="space-y-1.5">
          {pins.map((pin) => {
            const mark = PIN_ICONS.find((i) => i.value === pin.icon) ?? PIN_ICONS[4]!
            return (
              <li key={pin.id} className="flex items-center gap-2.5 rounded-xl bg-slate-veil/60 p-2.5">
                <span className={`shrink-0 ${pin.isHome ? 'text-emerald' : 'text-ink-dim'}`}>
                  {mark.render(20)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {pin.label}
                    {pin.isHome && (
                      <span className="ml-1.5 rounded-full bg-emerald/15 px-1.5 py-0.5 text-[10px] tracking-wide text-emerald uppercase">
                        home
                      </span>
                    )}
                  </span>
                  <span className="block truncate text-[12px] text-ink-faint">
                    {[pin.cityName, pin.countryName].filter(Boolean).join(', ') ||
                      `${pin.lat.toFixed(3)}, ${pin.lng.toFixed(3)}`}
                  </span>
                </span>
                {!pin.isHome && (
                  <button
                    onClick={() => makeHome(pin)}
                    aria-label={`Make ${pin.label} home`}
                    title="Make this home"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink-dim active:bg-raise-strong"
                  >
                    <IconHome size={17} />
                  </button>
                )}
                <button
                  onClick={() => remove(pin)}
                  aria-label={`Remove ${pin.label}`}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-rose/80 active:bg-rose/15"
                >
                  <IconTrash size={17} />
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {!adding ? (
        <button
          onClick={() => setAdding(true)}
          className="w-full rounded-xl border border-dashed border-line py-2.5 text-sm text-ink-dim active:bg-raise"
        >
          {pins.length ? 'Add another place' : 'Set your hometown'}
        </button>
      ) : (
        <div className="space-y-2 rounded-xl bg-slate-veil/60 p-3">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="What do you call it? e.g. Home, Office"
            aria-label="Label"
            autoFocus
            className="field field-sm"
          />

          <div className="flex gap-1.5">
            {PIN_ICONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setIcon(option.value)}
                aria-pressed={icon === option.value}
                aria-label={option.label}
                title={option.label}
                className={`grid h-10 flex-1 place-items-center rounded-lg transition-colors ${
                  icon === option.value
                    ? 'bg-accent/20 text-accent'
                    : 'bg-void/40 text-ink-faint active:bg-raise'
                }`}
              >
                {option.render(19)}
              </button>
            ))}
          </div>

          {chosen ? (
            <div className="flex items-start gap-2 rounded-lg bg-void/40 p-2.5">
              <span className="mt-0.5 shrink-0 text-emerald">
                <IconPin size={18} />
              </span>
              <span className="min-w-0 flex-1 text-sm">
                <span className="block truncate font-medium">{chosen.name}</span>
                <span className="block truncate text-[12px] text-ink-faint">{chosen.label}</span>
              </span>
              <button onClick={() => setChosen(null)} className="shrink-0 text-[12px] text-ink-dim">
                Change
              </button>
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      search()
                    }
                  }}
                  placeholder="Search for where it is"
                  aria-label="Search for the location"
                  className="field field-sm min-w-0 flex-1"
                />
                <button
                  onClick={search}
                  disabled={query.trim().length < 2 || searching}
                  className="grid w-11 shrink-0 place-items-center rounded-lg bg-accent/15 text-accent disabled:opacity-40"
                >
                  {searching ? <IconSpin size={17} /> : <IconSearch size={18} />}
                </button>
              </div>
              {results.length > 0 && (
                <ul className="max-h-44 overflow-y-auto rounded-lg bg-void/40">
                  {results.map((hit, i) => (
                    <li key={`${hit.osmId ?? i}-${hit.lat}`}>
                      <button
                        onClick={() => {
                          setChosen(hit)
                          setResults([])
                        }}
                        className="w-full px-2.5 py-2 text-left text-sm active:bg-raise"
                      >
                        <span className="block truncate font-medium">{hit.name}</span>
                        <span className="block truncate text-[12px] text-ink-faint">
                          {hit.label}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          <div className="flex gap-2">
            <button
              onClick={() => {
                setAdding(false)
                setChosen(null)
                setResults([])
              }}
              className="flex-1 rounded-lg py-2 text-sm text-ink-dim"
            >
              Cancel
            </button>
            <button
              onClick={save}
              disabled={!chosen || !label.trim() || busy}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-accent py-2 text-sm font-medium text-void disabled:opacity-40"
            >
              {busy && <IconSpin size={16} />}
              {willBeHome || icon === 'home' ? 'Save as home' : 'Save'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Turns the journeys the app has already inferred into real trips, one at a time.
 *
 * The globe colours markers by inferred group whether or not trips exist, so this
 * changes nothing visually — what it buys is a *name* per journey and the per-trip
 * statistics, which need a row to hang off. Entries already assigned to a trip are
 * left exactly as they are; only the ungrouped ones are offered.
 *
 * It steps through them rather than creating all eleven in one go because a
 * 20-day gap is a heuristic, not a fact: two of your "journeys" are really one
 * trip with a weekend at home in the middle, and one is a single airport
 * transfer that deserves no trip at all. You only find that out by looking at
 * what is in each one, so that is what this shows you — with the title editable
 * and every entry droppable before anything is written.
 */
function GroupIntoTrips({
  index,
  onChanged,
  onError,
  onNotice,
}: {
  index: AtlasIndex
  onChanged: () => void
  onError: (m: string) => void
  onNotice: (m: string) => void
}) {
  const [reviewing, setReviewing] = useState(false)

  // Only the inferred ones: anything already in a trip is somebody's decision.
  const groups = groupVisits(index.payload.visits).filter((g) => !g.tripId)

  if (!groups.length) return null

  return (
    <>
      <button
        onClick={() => setReviewing(true)}
        className="flex w-full items-center gap-3 rounded-xl bg-slate-veil/60 p-3.5 text-left active:bg-slate-veil"
      >
        <span className="shrink-0 text-accent">
          <IconSuitcase size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Review {groups.length} journeys</span>
          <span className="block text-sm leading-snug text-ink-faint">
            Your entries fall into {groups.length} runs separated by more than 20 days. Name each
            one, drop anything that does not belong, and skip the ones that are not really trips.
          </span>
        </span>
      </button>

      {reviewing && (
        <TripReview
          index={index}
          groups={groups}
          onChanged={onChanged}
          onError={onError}
          onNotice={onNotice}
          onClose={() => setReviewing(false)}
        />
      )}
    </>
  )
}

/** A default title: the date range, which is what you would have typed anyway. */
function defaultTitle(group: VisitGroup): string {
  const from = formatVisitDate(group.firstOn, 'day')
  const to = formatVisitDate(group.lastOn, 'day')
  return group.firstOn === group.lastOn ? from : `${from} – ${to}`
}

/**
 * One journey at a time: its name, its entries, and what to do with it.
 *
 * State is keyed by group index rather than held for only the current step, so
 * stepping back to journey 2 after editing journey 3 finds journey 2 exactly as
 * you left it.
 */
function TripReview({
  index,
  groups,
  onChanged,
  onError,
  onNotice,
  onClose,
}: {
  index: AtlasIndex
  groups: VisitGroup[]
  onChanged: () => void
  onError: (m: string) => void
  onNotice: (m: string) => void
  onClose: () => void
}) {
  const [step, setStep] = useState(0)
  const [titles, setTitles] = useState<Map<number, string>>(new Map())
  const [dropped, setDropped] = useState<Map<number, Set<string>>>(new Map())
  const [created, setCreated] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  /**
   * Step -> an existing trip to file this journey under instead of making a new
   * one.
   *
   * This is the fix for the heuristic's main failure: a fortnight in Rajasthan with
   * a weekend at home in the middle arrives here as *two* journeys, and both belong
   * to one trip. Typing the name of a trip you already have offers it, and filing
   * the second half under it merges them.
   */
  const [attachTo, setAttachTo] = useState<Map<number, string>>(new Map())

  const group = groups[step]
  const title = titles.get(step) ?? (group ? defaultTitle(group) : '')
  const excluded = dropped.get(step) ?? new Set<string>()
  const keeping = group ? group.visitIds.filter((id) => !excluded.has(id)) : []

  /** The entries in this journey, in date order, with their place names. */
  const rows: { visit: AtlasVisit; place: AtlasPlace | null }[] = []
  for (const id of group?.visitIds ?? []) {
    const visit = index.visitsById.get(id)
    if (visit) rows.push({ visit, place: index.placesById.get(visit.placeId) ?? null })
  }
  rows.sort((a, b) => a.visit.visitedOn.localeCompare(b.visit.visitedOn))

  const attachedId = attachTo.get(step) ?? null
  const attached = attachedId ? index.tripsById.get(attachedId) : undefined

  /** Existing trips whose name contains what you have typed. */
  const needle = title.trim().toLowerCase()
  const suggestions = needle
    ? [...index.tripsById.values()]
        .filter((t) => t.title.toLowerCase().includes(needle) && t.title !== title.trim())
        .slice(0, 4)
    : []

  function setTitleFor(value: string) {
    setTitles((prev) => new Map(prev).set(step, value))
    // Typing again means you are naming something new, so any chosen trip is no
    // longer what you meant.
    setAttachTo((prev) => {
      if (!prev.has(step)) return prev
      const next = new Map(prev)
      next.delete(step)
      return next
    })
  }

  function toggle(visitId: string) {
    setDropped((prev) => {
      const next = new Map(prev)
      const set = new Set(next.get(step) ?? [])
      if (set.has(visitId)) set.delete(visitId)
      else set.add(visitId)
      next.set(step, set)
      return next
    })
  }

  function advance() {
    if (step + 1 < groups.length) setStep(step + 1)
    else finish()
  }

  function finish() {
    if (created.length) {
      onNotice(`Filed ${created.length} ${created.length === 1 ? 'journey' : 'journeys'}: ${created.join(', ')}.`)
      onChanged()
    }
    onClose()
  }

  async function createThis() {
    if (!group || busy || !title.trim() || !keeping.length) return
    setBusy(true)
    try {
      // Either file this journey under a trip that already exists, or make one.
      const tripId =
        attachedId ??
        (
          await api.createTrip({
            title: title.trim(),
            startDate: group.firstOn,
            endDate: group.lastOn,
            // The colour follows the journey's position in time, matching what
            // the markers were already drawn in before it had a name.
            color: colourForGroup(step),
          })
        ).trip.id

      await api.patchVisits(keeping, { tripId })
      setCreated((prev) => [...prev, title.trim()])
      advance()
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Could not save that trip.')
    } finally {
      setBusy(false)
    }
  }

  if (!group) return null

  return (
    /* z-60 so it sits over the settings sheet that launched it. */
    <div className="fixed inset-0 z-60 flex items-end justify-center bg-void/85 backdrop-blur-sm md:items-center">
      <div className="surface flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl md:max-w-lg md:rounded-2xl">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
          <button
            onClick={finish}
            aria-label="Stop reviewing"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-dim active:bg-raise"
          >
            <IconX size={22} />
          </button>
          <h2 className="min-w-0 truncate font-semibold">
            Journey {step + 1} of {groups.length}
          </h2>
          <span className="shrink-0 text-xs text-ink-faint">
            {created.length} made
          </span>
        </header>

        {/* A bar rather than a number: eleven journeys is a lot of steps, and
            seeing the end approach is what makes it feel finishable. */}
        <div className="h-1 shrink-0 bg-raise-strong">
          <div
            className="h-full bg-accent transition-[width] duration-300"
            style={{ width: `${((step + 1) / groups.length) * 100}%` }}
          />
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
          <label className="block">
            <span className="mb-1 block text-xs tracking-wide text-ink-faint uppercase">
              Trip name
            </span>
            <input
              value={title}
              onChange={(e) => setTitleFor(e.target.value)}
              placeholder={defaultTitle(group)}
              className="field w-full"
            />
          </label>

          {/* Existing trips that match. Tapping one files this journey under it
              rather than creating a second trip with a near-identical name. */}
          {suggestions.length > 0 && !attached && (
            <div className="flex flex-wrap gap-1.5">
              {suggestions.map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    setTitles((prev) => new Map(prev).set(step, t.title))
                    setAttachTo((prev) => new Map(prev).set(step, t.id))
                  }}
                  className="flex items-center gap-1.5 rounded-full bg-raise px-2.5 py-1 text-[12px] active:bg-raise-strong"
                >
                  <IconSuitcase size={13} />
                  {t.title}
                  <span className="text-ink-faint">
                    {index.visitsByTrip.get(t.id)?.length ?? 0}
                  </span>
                </button>
              ))}
            </div>
          )}

          {attached && (
            <div className="flex items-center gap-2 rounded-xl bg-accent/10 p-2.5 text-[12px]">
              <span className="shrink-0 text-accent">
                <IconSuitcase size={16} />
              </span>
              <span className="min-w-0 flex-1">
                Adding to <span className="font-semibold">{attached.title}</span>, which already
                has {index.visitsByTrip.get(attached.id)?.length ?? 0}{' '}
                {(index.visitsByTrip.get(attached.id)?.length ?? 0) === 1 ? 'entry' : 'entries'}.
              </span>
              <button
                onClick={() =>
                  setAttachTo((prev) => {
                    const next = new Map(prev)
                    next.delete(step)
                    return next
                  })
                }
                aria-label="Make a new trip instead"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-dim active:bg-raise"
              >
                <IconX size={15} />
              </button>
            </div>
          )}

          <p className="text-sm text-ink-dim">
            {formatVisitDate(group.firstOn, 'day')} – {formatVisitDate(group.lastOn, 'day')} ·{' '}
            {keeping.length} of {group.visitIds.length}{' '}
            {group.visitIds.length === 1 ? 'entry' : 'entries'} included
          </p>

          <ul className="space-y-1.5">
            {rows.map(({ visit, place }) => {
              const isDropped = excluded.has(visit.id)
              return (
                <li key={visit.id}>
                  <button
                    onClick={() => toggle(visit.id)}
                    aria-pressed={!isDropped}
                    className={`flex w-full items-center gap-3 rounded-xl p-2.5 text-left active:bg-slate-veil ${
                      isDropped ? 'bg-slate-veil/25 opacity-50' : 'bg-slate-veil/60'
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`grid h-6 w-6 shrink-0 place-items-center rounded-md border ${
                        isDropped
                          ? 'border-line-soft text-transparent'
                          : 'border-accent bg-accent text-void'
                      }`}
                    >
                      <IconCheck size={15} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {place?.name ?? 'Unknown place'}
                      </span>
                      <span className="block text-[11px] text-ink-faint">
                        {formatVisitDate(visit.visitedOn, visit.precision)}
                        {place?.cityName ? ` · ${place.cityName}` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>

        <div className="flex shrink-0 gap-2 border-t border-line-soft p-3 pb-safe">
          {step > 0 && (
            <button
              onClick={() => setStep(step - 1)}
              disabled={busy}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-ink-dim active:bg-raise disabled:opacity-40"
              aria-label="Previous journey"
            >
              <IconChevronLeft size={22} />
            </button>
          )}
          <button
            onClick={advance}
            disabled={busy}
            className="flex-1 rounded-xl bg-raise py-2.5 text-sm font-medium text-ink-dim active:bg-raise-strong disabled:opacity-40"
          >
            {step + 1 < groups.length ? 'Skip' : 'Finish'}
          </button>
          <button
            onClick={createThis}
            disabled={busy || !title.trim() || !keeping.length}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-accent py-2.5 text-sm font-medium text-void disabled:opacity-40"
          >
            {busy && <IconSpin size={16} />}
            {attached ? 'Add to trip' : 'Create trip'}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Tags every entry that has none, from OpenStreetMap's own classification.
 *
 * One reverse-geocode per untagged *place*, paced to stay inside the free
 * geocoder's limits, then one bulk write per place. Tags are *merged*, never
 * replaced, so anything you typed yourself survives — and a place OSM cannot
 * classify is skipped rather than given a guess.
 */
function BackfillTags({
  index,
  onChanged,
  onError,
  onNotice,
}: {
  index: AtlasIndex
  onChanged: () => void
  onError: (m: string) => void
  onNotice: (m: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })

  // Places whose every entry is untagged. A place with one tagged visit has been
  // curated already and is left alone.
  const candidates = index.payload.places.filter((place) => {
    const visits = index.visitsByPlace.get(place.id) ?? []
    return visits.length > 0 && visits.every((v) => v.tags.length === 0)
  })

  const minutes = Math.max(1, Math.ceil((candidates.length * 0.6) / 60))

  async function run() {
    if (!candidates.length || busy) return
    setBusy(true)
    setProgress({ done: 0, total: candidates.length })

    let tagged = 0
    let skipped = 0
    try {
      for (const [i, place] of candidates.entries()) {
        // The nearest-feature lookup the dropped-pin picker uses, asking for one.
        const { results } = await api.nearby(place.lat, place.lng, 1)
        const hit = results[0]
        const tags = hit ? tagsFromOsm(hit) : []

        if (tags.length) {
          const ids = (index.visitsByPlace.get(place.id) ?? []).map((v) => v.id)
          if (ids.length) {
            await api.patchVisits(ids, { addTags: tags })
            tagged += ids.length
          }
        } else {
          skipped++
        }

        setProgress({ done: i + 1, total: candidates.length })
        // ~107 lookups a minute, the same pacing the CSV importer uses.
        await new Promise((resolve) => setTimeout(resolve, 560))
      }
      onNotice(describeBackfill(tagged, skipped))
      onChanged()
    } catch (err) {
      onError(
        err instanceof ApiError
          ? `Stopped after ${tagged} entries: ${err.message}`
          : `Stopped after ${tagged} entries.`,
      )
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  if (!candidates.length) return null

  return (
    <button
      onClick={run}
      disabled={busy}
      className="flex w-full items-center gap-3 rounded-xl bg-slate-veil/60 p-3.5 text-left active:bg-slate-veil disabled:opacity-60"
    >
      <span className="shrink-0 text-accent">
        {busy ? <IconSpin size={22} /> : <IconTag size={22} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">
          {busy
            ? `Tagging… ${progress.done} of ${progress.total}`
            : `Auto-tag ${candidates.length} untagged places`}
        </span>
        <span className="block text-sm leading-snug text-ink-faint">
          From OpenStreetMap's own classification — historic, garden, museum, railway. Merged
          with anything you typed, never replacing it. Takes about {minutes} minute
          {minutes === 1 ? '' : 's'}.
        </span>
      </span>
    </button>
  )
}

/**
 * The same place recorded twice, and a way to fold the pairs together.
 *
 * A diary assembled from a geocoder, a spreadsheet and Google Takeout accumulates
 * these silently: "Howrah Junction" and "Howrah Railway Station", sixty metres
 * apart, two dots on the map and a visit count that under-reports the station you
 * pass through most.
 *
 * Detection runs locally on the atlas already in memory — no request, no waiting —
 * and every pair is shown with its distance and why it matched, because a merge
 * cannot be undone and the judgement has to be yours.
 */
function FindDuplicates({
  index,
  onChanged,
  onError,
  onNotice,
}: {
  index: AtlasIndex
  onChanged: () => void
  onError: (m: string) => void
  onNotice: (m: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  /** Pairs dismissed this session — genuinely different places, left alone. */
  const [ignored, setIgnored] = useState<Set<string>>(new Set())

  const pairs = findDuplicates(index).filter((p) => !ignored.has(p.drop.id))

  async function merge(keepId: string, dropId: string, keepName: string) {
    if (busy) return
    setBusy(dropId)
    try {
      const result = await api.mergePlaces(keepId, dropId)
      onNotice(
        `Merged into “${keepName}” — ${result.movedVisits} ${
          result.movedVisits === 1 ? 'entry' : 'entries'
        } moved.`,
      )
      onChanged()
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Could not merge those places.')
    } finally {
      setBusy(null)
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 rounded-xl bg-slate-veil/60 p-3.5 text-left active:bg-slate-veil"
      >
        <span className="shrink-0 text-accent">
          <IconSearch size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">
            {pairs.length > 0
              ? `Review ${pairs.length} possible ${pairs.length === 1 ? 'duplicate' : 'duplicates'}`
              : 'Look for duplicate places'}
          </span>
          <span className="block text-sm leading-snug text-ink-faint">
            The same doorway recorded under two names, close together and alike. Nothing is
            merged without your say.
          </span>
        </span>
      </button>
    )
  }

  return (
    <div className="rounded-xl bg-slate-veil/60 p-3">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-sm font-medium">
          {pairs.length === 0
            ? 'No duplicates found'
            : `${pairs.length} possible ${pairs.length === 1 ? 'duplicate' : 'duplicates'}`}
        </p>
        <button
          onClick={() => setOpen(false)}
          aria-label="Close duplicate review"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-dim active:bg-raise"
        >
          <IconX size={17} />
        </button>
      </div>

      {pairs.length === 0 && (
        <p className="mt-1 text-[12px] leading-relaxed text-ink-faint">
          Every place in the diary is either far enough apart or named differently enough to be
          its own entry.
        </p>
      )}

      <ul className="mt-2 space-y-2">
        {pairs.map((pair) => (
          <li key={pair.drop.id} className="rounded-lg bg-raise p-2.5">
            <p className="text-[11px] tracking-wide text-ink-faint uppercase">{pair.reason}</p>
            <p className="mt-1 text-[13px]">
              <span className="font-semibold">{pair.keep.name}</span>
              <span className="text-ink-faint">
                {' '}
                · keeps {pair.keepVisits} {pair.keepVisits === 1 ? 'entry' : 'entries'}
              </span>
            </p>
            <p className="text-[13px] text-ink-dim">
              absorbs <span className="font-medium">{pair.drop.name}</span>
              <span className="text-ink-faint">
                {' '}
                · {pair.dropVisits} {pair.dropVisits === 1 ? 'entry' : 'entries'} moved
              </span>
            </p>
            <div className="mt-2 flex gap-2">
              <button
                onClick={() =>
                  setIgnored((prev) => new Set(prev).add(pair.drop.id))
                }
                disabled={busy !== null}
                className="rounded-lg px-2.5 py-1.5 text-[12px] text-ink-dim active:bg-raise-strong disabled:opacity-40"
              >
                Different places
              </button>
              <button
                onClick={() => merge(pair.keep.id, pair.drop.id, pair.keep.name)}
                disabled={busy !== null}
                className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[12px] font-medium text-void disabled:opacity-40"
              >
                {busy === pair.drop.id && <IconSpin size={13} />}
                Merge
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

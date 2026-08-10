import { useState } from 'react'
import type { AtlasPin, AtlasTrip, GeocodeResult, PinIcon } from '@shared/types'
import type { AtlasIndex } from '@/lib/atlas'
import { ApiError, api } from '@/lib/api'
import { describeBackfill, tagsFromOsm } from '@/lib/osmTags'
import { colourForGroup, groupVisits } from '@/lib/grouping'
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
  IconHeart,
  IconHome,
  IconDownload,
  IconPencil,
  IconPin,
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
                    visitCount={index.visitsByTrip.get(trip.id)?.length ?? 0}
                    onChanged={onChanged}
                    onError={setError}
                  />
                ))}
              </ul>
              <p className="mt-1.5 px-1 text-[11px] leading-relaxed text-ink-faint">
                Deleting a trip keeps its entries — they simply stop being grouped. Rename
                one to fix a typo rather than recreating it.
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
  visitCount,
  onChanged,
  onError,
}: {
  trip: AtlasTrip
  visitCount: number
  onChanged: () => void
  onError: (message: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(trip.title)
  const [busy, setBusy] = useState(false)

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
    <li className="flex items-center gap-2 rounded-xl bg-slate-veil/60 p-2.5">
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
            onClick={remove}
            aria-label={`Delete the trip ${trip.title}`}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-rose/80 active:bg-rose/15"
          >
            <IconTrash size={17} />
          </button>
        </>
      )}
    </li>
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
 * Writes the journeys the app has already inferred into real trips.
 *
 * The globe colours arcs by inferred group whether or not trips exist, so this
 * changes nothing visually — what it buys is a *name* per journey and the per-trip
 * statistics, which need a row to hang off. Entries already assigned to a trip are
 * left exactly as they are; only the ungrouped ones are filed.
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
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })

  // Only the inferred ones: anything already in a trip is somebody's decision.
  const groups = groupVisits(index.payload.visits).filter((g) => !g.tripId)

  async function run() {
    if (!groups.length || busy) return
    if (
      !window.confirm(
        `Create ${groups.length} trips from the gaps between your entries? ` +
          'Nothing is deleted, and you can rename or delete any of them afterwards.',
      )
    ) {
      return
    }

    setBusy(true)
    setProgress({ done: 0, total: groups.length })
    let created = 0
    try {
      for (const [i, group] of groups.entries()) {
        const from = formatVisitDate(group.firstOn, 'day')
        const to = formatVisitDate(group.lastOn, 'day')
        const { trip } = await api.createTrip({
          title: group.firstOn === group.lastOn ? from : `${from} – ${to}`,
          startDate: group.firstOn,
          endDate: group.lastOn,
          // The same colour the globe was already drawing it in, so naming a
          // journey does not change how it looks.
          color: colourForGroup(i),
        })
        await api.patchVisits(group.visitIds, { tripId: trip.id })
        created++
        setProgress({ done: created, total: groups.length })
      }
      onNotice(`Created ${created} ${created === 1 ? 'trip' : 'trips'}. Rename them above.`)
      onChanged()
    } catch (err) {
      onError(
        err instanceof ApiError
          ? `Stopped after ${created}: ${err.message}`
          : `Stopped after ${created} trips.`,
      )
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  if (!groups.length) return null

  return (
    <button
      onClick={run}
      disabled={busy}
      className="flex w-full items-center gap-3 rounded-xl bg-slate-veil/60 p-3.5 text-left active:bg-slate-veil disabled:opacity-60"
    >
      <span className="shrink-0 text-accent">
        {busy ? <IconSpin size={22} /> : <IconSuitcase size={22} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">
          {busy
            ? `Creating trips… ${progress.done} of ${progress.total}`
            : `Group ${groups.length} journeys into trips`}
        </span>
        <span className="block text-sm leading-snug text-ink-faint">
          Your entries fall into {groups.length} runs separated by more than 20 days. Each
          becomes a trip you can rename.
        </span>
      </span>
    </button>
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

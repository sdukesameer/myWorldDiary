import { useState } from 'react'
import type { AtlasTrip } from '@shared/types'
import type { AtlasIndex } from '@/lib/atlas'
import { ApiError, api } from '@/lib/api'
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
  IconDownload,
  IconPencil,
  IconSpinner,
  IconSuitcase,
  IconTrash,
  IconUpload,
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

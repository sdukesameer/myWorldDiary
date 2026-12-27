import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useAtlas, ATLAS_KEY } from '@/hooks/useAtlas'
import { formatVisitDate } from '@/lib/atlas'
import { flagEmoji } from '@/lib/geo'
import { UnauthorizedError, api } from '@/lib/api'
import LoginDialog from '@/components/LoginDialog'
import TagsInput from '@/components/TagsInput'
import { parseTags } from '@/lib/tags'
import { READ_ONLY_MESSAGE, canEdit } from '@/lib/access'
import type { Access } from '@/lib/access'
import {
  IconCheck,
  IconChevronLeft,
  IconKey,
  IconSearch,
  IconSpinner,
  IconTrash,
  IconX,
} from '@/components/icons'

/** One row's pending change. */
interface RowEdit {
  visitedOn?: string
  tripId?: string | null
  tags?: string[]
}

interface EntriesRouteProps {
  onLocked: () => void
  access: Access
  onSignedIn: () => void
}

/**
 * Every entry in the diary, editable.
 *
 * Its own page rather than a section that unfolds inside the passport. The
 * passport is a set of *summaries* you read top to bottom; this is a hundred-odd
 * rows of dates and dropdowns you work through. Sharing a scroll container meant
 * every trip to this list started by scrolling past the whole passport, and the
 * save bar floated over statistics it had nothing to do with.
 *
 * Dates, trips and tags are editable here. The place is not: that is what the
 * entry *is*, and letting it change in a bulk list would be a way to silently move
 * a memory somewhere it never happened.
 */
export default function EntriesRoute({ onLocked, access, onSignedIn }: EntriesRouteProps) {
  const { index, isLoading, error } = useAtlas()
  const queryClient = useQueryClient()
  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ATLAS_KEY }),
    [queryClient],
  )

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [query, setQuery] = useState('')

  /**
   * Edits made but not yet written.
   *
   * Held here rather than saved per keystroke: retagging twelve entries is one
   * decision, and a request per character would be both slow and impossible to
   * undo. The bar at the bottom is the commit point, and nothing reaches the
   * database until it is pressed.
   */
  const [edits, setEdits] = useState<Map<string, RowEdit>>(new Map())
  const [saving, setSaving] = useState(false)

  const editable = canEdit(access)

  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])

  const editOne = useCallback((id: string, change: RowEdit) => {
    setEdits((prev) => {
      const next = new Map(prev)
      next.set(id, { ...next.get(id), ...change })
      return next
    })
  }, [])

  /**
   * Writes the pending edits.
   *
   * One request per distinct change rather than one per row: twelve entries moved
   * to the same trip is a single call. Rows are grouped by the exact change made,
   * which for the common case — tick a run of entries, set one trip — collapses to
   * one round trip.
   */
  const saveEdits = useCallback(async () => {
    if (!edits.size || saving) return
    setSaving(true)
    try {
      const byChange = new Map<string, { ids: string[]; set: Record<string, unknown> }>()
      for (const [id, change] of edits) {
        const key = JSON.stringify(change)
        const bucket = byChange.get(key)
        if (bucket) bucket.ids.push(id)
        else byChange.set(key, { ids: [id], set: change as Record<string, unknown> })
      }
      for (const { ids, set } of byChange.values()) {
        await api.patchVisits(ids, set)
      }
      setEdits(new Map())
      setSelected(new Set())
      refresh()
    } catch (err) {
      if (err instanceof UnauthorizedError) onLocked()
      else window.alert('Could not save those changes.')
    } finally {
      setSaving(false)
    }
  }, [edits, saving, refresh, onLocked])

  /** Applies one change to every ticked row at once. */
  const applyToSelected = useCallback(
    (change: RowEdit) => {
      setEdits((prev) => {
        const next = new Map(prev)
        for (const id of selected) next.set(id, { ...next.get(id), ...change })
        return next
      })
    },
    [selected],
  )

  const toggleOne = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  /**
   * Newest first, narrowed by the search box.
   *
   * The filter exists because this is a page you arrive at to change *one* entry as
   * often as to sweep through all of them, and scrolling 127 rows to find a
   * misdated Howrah Junction is not a thing anyone should have to do.
   */
  const rows = useMemo(() => {
    if (!index) return []
    const all = [...index.chronological].reverse()
    const needle = query.trim().toLowerCase()
    if (!needle) return all
    return all.filter((v) =>
      [
        v.place.name,
        v.place.cityName,
        v.place.countryName,
        v.title,
        v.visitedOn,
        v.tags.join(' '),
        v.tripId ? index.tripsById.get(v.tripId)?.title : null,
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(needle)),
    )
  }, [index, query])

  /** Select-all applies to what is on screen, not to the whole diary. */
  const allShownSelected = rows.length > 0 && rows.every((v) => selected.has(v.id))

  const toggleAll = useCallback(() => {
    setSelected((prev) => {
      if (rows.length && rows.every((v) => prev.has(v.id))) {
        const next = new Set(prev)
        for (const v of rows) next.delete(v.id)
        return next
      }
      const next = new Set(prev)
      for (const v of rows) next.add(v.id)
      return next
    })
  }, [rows])

  /**
   * Removes every ticked entry in one request.
   *
   * One confirm for the whole selection rather than one per row — the point of
   * selecting twelve things is not to then answer twelve dialogs.
   */
  const deleteSelected = useCallback(async () => {
    const ids = [...selected]
    if (!ids.length || deleting) return
    if (
      !window.confirm(
        `Delete ${ids.length} ${ids.length === 1 ? 'entry' : 'entries'}? This cannot be undone.`,
      )
    ) {
      return
    }

    setDeleting(true)
    try {
      await api.deleteVisits(ids)
      setSelected(new Set())
      refresh()
    } catch (err) {
      if (err instanceof UnauthorizedError) onLocked()
      else window.alert('Could not delete those entries. Nothing was changed.')
    } finally {
      setDeleting(false)
    }
  }, [selected, deleting, refresh, onLocked])

  if (isLoading || !index) {
    return (
      <div className="grid min-h-dvh place-items-center bg-void">
        <div className="text-accent" role="status" aria-label="Loading your entries">
          <IconSpinner size={40} />
        </div>
      </div>
    )
  }

  const trips = [...index.tripsById.values()]

  return (
    <div className="h-dvh overflow-y-auto overscroll-contain bg-void pb-[calc(var(--nav-h)+7rem)] pt-safe px-safe">
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-void/85 px-3 py-2.5 backdrop-blur">
        <Link
          to="/passport"
          aria-label="Back to the passport"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-dim active:bg-raise"
        >
          <IconChevronLeft size={24} />
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">
          Entries
          <span className="ml-2 text-sm font-normal text-ink-faint">
            {rows.length === index.chronological.length
              ? index.chronological.length
              : `${rows.length} of ${index.chronological.length}`}
          </span>
        </h1>
        {!editable && (
          <button
            onClick={() => setSigningIn(true)}
            aria-label="Sign in to edit"
            title={READ_ONLY_MESSAGE}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-emerald active:bg-raise"
          >
            <IconKey size={22} />
          </button>
        )}
      </header>

      <div className="space-y-2 px-3">
        {/* --- find --- */}
        <label className="relative block">
          <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-faint">
            <IconSearch size={17} />
          </span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by place, trip, tag or date"
            aria-label="Filter entries"
            className="field w-full pl-10"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              aria-label="Clear the filter"
              className="absolute top-1/2 right-2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-ink-faint active:bg-raise"
            >
              <IconX size={16} />
            </button>
          )}
        </label>

        {/* --- select all --- */}
        <div
          className={`flex items-center justify-between px-1 text-xs ${
            editable && rows.length ? '' : 'hidden'
          }`}
        >
          <button onClick={toggleAll} className="-my-1 py-3 font-medium text-accent">
            {allShownSelected ? 'Clear selection' : `Select all ${rows.length}`}
          </button>
          {selected.size > 0 && <span className="text-ink-faint">{selected.size} selected</span>}
        </div>

        {/* One change, applied to everything ticked. */}
        {editable && selected.size > 0 && (
          <div className="flex flex-wrap gap-2 rounded-xl bg-raise/60 p-2.5">
            <select
              onChange={(e) => {
                applyToSelected({ tripId: e.target.value || null })
                e.currentTarget.selectedIndex = 0
              }}
              aria-label={`Set the trip for ${selected.size} entries`}
              className="field field-sm min-w-0 flex-1 text-xs"
            >
              <option value="__">Move {selected.size} to a trip…</option>
              <option value="">No trip</option>
              {trips.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
            <input
              placeholder={`Set tags on ${selected.size}…`}
              aria-label="Tags for the selected entries"
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                const tags = parseTags(e.currentTarget.value)
                if (tags.length) applyToSelected({ tags })
                e.currentTarget.value = ''
              }}
              className="field field-sm min-w-0 flex-1 text-xs"
            />
          </div>
        )}

        {rows.length === 0 && (
          <p className="px-1 py-8 text-center text-sm text-ink-faint">
            {query.trim() ? `Nothing matches “${query.trim()}”.` : 'No entries yet.'}
          </p>
        )}

        <ol className="space-y-1">
          {rows.map((visit) => {
            const isChecked = selected.has(visit.id)
            const edit = edits.get(visit.id)
            return (
              <li key={visit.id}>
                <div
                  className={`flex items-center gap-2 rounded-lg pr-2 transition-colors ${
                    edit
                      ? 'bg-gold/10 ring-1 ring-gold/30'
                      : isChecked
                        ? 'bg-accent/10'
                        : 'bg-slate-veil/40'
                  }`}
                >
                  {/* A real checkbox, so the whole row stays a link and the two
                      actions never fight over the same tap. */}
                  <label
                    className={`grid h-11 w-11 shrink-0 cursor-pointer place-items-center ${
                      editable ? '' : 'hidden'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleOne(visit.id)}
                      aria-label={`Select ${visit.place.name}, ${formatVisitDate(visit.visitedOn, visit.precision)}`}
                      className="h-[18px] w-[18px] accent-[var(--color-accent)]"
                    />
                  </label>

                  {editable ? (
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 py-1.5">
                      <input
                        type="date"
                        value={edit?.visitedOn ?? visit.visitedOn}
                        onChange={(e) => editOne(visit.id, { visitedOn: e.target.value })}
                        aria-label={`Date for ${visit.place.name}`}
                        className="field field-sm w-[9.5rem] shrink-0"
                      />
                      <Link
                        to={`/?place=${visit.place.id}`}
                        className="min-w-0 flex-1 basis-40 truncate py-2 text-sm underline-offset-2 hover:underline"
                      >
                        {visit.place.name}
                        {visit.title && <span className="text-ink-faint"> — {visit.title}</span>}
                      </Link>
                      <select
                        // null is a pending "No trip", not "unchanged", so it must not
                        // fall back to the saved trip.
                        value={(edit && 'tripId' in edit ? edit.tripId : visit.tripId) ?? ''}
                        onChange={(e) => editOne(visit.id, { tripId: e.target.value || null })}
                        aria-label={`Trip for ${visit.place.name}`}
                        className="field field-sm w-36 shrink-0 text-xs"
                      >
                        <option value="">No trip</option>
                        {trips.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title}
                          </option>
                        ))}
                      </select>
                      <TagsInput
                        tags={edit?.tags ?? visit.tags}
                        onChange={(tags) => editOne(visit.id, { tags })}
                        placeholder="tags"
                        aria-label={`Tags for ${visit.place.name}`}
                        className="field field-sm w-40 shrink-0 text-xs"
                      />
                      <span className="shrink-0 text-sm">{flagEmoji(visit.place.countryCode)}</span>
                    </div>
                  ) : (
                    <Link
                      to={`/?place=${visit.place.id}`}
                      className="flex min-w-0 flex-1 items-baseline gap-3 py-2.5 pl-3"
                    >
                      <span className="w-24 shrink-0 text-xs text-ink-faint">
                        {formatVisitDate(visit.visitedOn, visit.precision)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {visit.place.name}
                        {visit.title && <span className="text-ink-faint"> — {visit.title}</span>}
                      </span>
                      <span className="shrink-0 text-sm">{flagEmoji(visit.place.countryCode)}</span>
                    </Link>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      </div>

      {/* --- save bar ---
          Floats above the scrolling list, so the action stays reachable however
          far down you have edited. */}
      {edits.size > 0 && (
        <div
          role="region"
          aria-label="Unsaved changes"
          className="fixed inset-x-0 bottom-[var(--nav-h)] z-30 px-3 pb-safe md:left-[var(--rail-w)]"
        >
          <div className="glass mx-auto mb-3 flex max-w-lg items-center gap-3 rounded-2xl px-3 py-2.5">
            <button
              onClick={() => setEdits(new Map())}
              className="tap-target px-2 text-sm text-ink-dim"
            >
              Discard
            </button>
            <span className="min-w-0 flex-1 truncate text-sm">
              {edits.size} {edits.size === 1 ? 'entry' : 'entries'} changed
            </span>
            <button
              onClick={saveEdits}
              disabled={saving}
              className="flex shrink-0 items-center gap-2 rounded-xl bg-accent px-4 py-2.5 font-medium text-void disabled:opacity-50"
            >
              {saving ? <IconSpinner size={18} /> : <IconCheck size={18} />}
              Save
            </button>
          </div>
        </div>
      )}

      {selected.size > 0 && edits.size === 0 && (
        <div
          role="region"
          aria-label="Selected entries"
          className="fixed inset-x-0 bottom-[var(--nav-h)] z-30 px-3 pb-safe md:left-[var(--rail-w)]"
        >
          <div className="glass mx-auto mb-3 flex max-w-lg items-center gap-3 rounded-2xl px-3 py-2.5">
            <button
              onClick={() => setSelected(new Set())}
              className="tap-target px-2 text-sm text-ink-dim"
            >
              Cancel
            </button>
            <span className="min-w-0 flex-1 truncate text-sm">
              {selected.size} {selected.size === 1 ? 'entry' : 'entries'} selected
            </span>
            <button
              onClick={deleteSelected}
              disabled={deleting}
              className="flex shrink-0 items-center gap-2 rounded-xl bg-rose px-4 py-2.5 font-medium text-void disabled:opacity-50"
            >
              {deleting ? <IconSpinner size={18} /> : <IconTrash size={18} />}
              Delete
            </button>
          </div>
        </div>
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

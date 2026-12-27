import { useMemo, useRef, useState } from 'react'
import type { AtlasTrip, BulkImportEntry, GeocodeResult } from '@shared/types'
import { ApiError, api } from '@/lib/api'
import {
  CSV_TEMPLATE,
  dateFromParts,
  describeFuzzyDate,
  looksLikeHeader,
  mapColumns,
  parseCsv,
  parseFuzzyDate,
} from '@/lib/csv'
import type { FuzzyDate } from '@/lib/csv'
import {
  IconAlert,
  IconCheck,
  IconDownload,
  IconSpinner,
  IconTable,
  IconX,
} from '@/components/icons'

type Stage = 'pick' | 'resolving' | 'review' | 'importing' | 'done'

interface BulkImportProps {
  /** Existing trips, offered as a destination for everything being imported. */
  trips?: AtlasTrip[]
  onClose: () => void
  onImported: () => void
}

/** One spreadsheet row, as it travels through the wizard. */
interface DraftRow {
  rowId: string
  /** Line in the original file, so an error can say which row to go and fix. */
  line: number
  name: string
  dateText: string
  date: FuzzyDate | null
  cityHint: string
  countryHint: string
  title: string
  notes: string
  rating: number | null
  tags: string[]
  /** Assigned in bulk on the review screen, not read from the sheet. */
  tripId: string | null

  state: 'pending' | 'resolving' | 'resolved' | 'failed'
  lat: number | null
  lng: number | null
  /** "Jantar Mantar, Jaipur, India" — what the geocoder decided this is. */
  resolvedLabel: string | null
  cityName: string | null
  countryName: string | null
  countryCode: string | null
  /** Alternatives, offered as a picker when the first guess looks wrong. */
  candidates: GeocodeResult[]
  error: string | null

  /** Filled in after the import runs. */
  outcome?: 'created' | 'failed'
  outcomeError?: string
}

/**
 * Two lookups run at once, spaced so no more than about 109 land per minute.
 *
 * The geocode endpoint allows 120 a minute and the free upstream services are
 * stricter still — a 400-row sheet fired off at full concurrency would trip the
 * limit within seconds and fail most of the rows for no reason but haste. The
 * spacing is what makes an import of a whole life's travel finish, slowly, at
 * the first attempt.
 */
const CONCURRENCY = 2
const MIN_REQUEST_GAP_MS = 550

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** True once a row has everything the server insists on. */
function isReady(row: DraftRow): boolean {
  return Boolean(row.name.trim()) && row.date !== null && row.lat !== null && row.lng !== null
}

function rowProblem(row: DraftRow): string | null {
  if (!row.name.trim()) return 'Needs a place name'
  if (!row.date) return row.dateText.trim() ? `Could not read "${row.dateText}"` : 'Needs a date'
  if (row.lat === null || row.lng === null) return row.error ?? 'No coordinates found'
  return null
}

/**
 * Bulk import from a spreadsheet.
 *
 * The shape of this is the same argument as the Takeout importer: nothing is
 * written until every row has been shown to you with what the geocoder made of
 * it. A sheet is exactly the kind of input where one mistyped column silently
 * puts four hundred pins in the wrong country, and unpicking that afterwards is
 * far harder than approving a list once.
 */
export default function BulkImport({ trips = [], onClose, onImported }: BulkImportProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [stage, setStage] = useState<Stage>('pick')
  const [rows, setRows] = useState<DraftRow[]>([])
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [summary, setSummary] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pasted, setPasted] = useState('')
  const [copied, setCopied] = useState(false)
  const [report, setReport] = useState<{ created: number; failed: number } | null>(null)

  /**
   * Rows ticked for the bulk actions below.
   *
   * Separate from "will be imported": every ready row is imported regardless. This
   * is about *which rows a tag or a trip is applied to*, so that a sheet covering
   * two journeys can be filed as two journeys in one pass.
   */
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulkTags, setBulkTags] = useState('')
  const [bulkTrip, setBulkTrip] = useState('')
  const [newTripTitle, setNewTripTitle] = useState('')
  const [creatingTrip, setCreatingTrip] = useState(false)
  const [localTrips, setLocalTrips] = useState<AtlasTrip[]>([])

  // Repeated place names are extremely common in a travel sheet ("Paris" a
  // dozen times). Caching by query turns those into one lookup, which under the
  // pacing above is the difference between a minute and ten.
  const geocodeCache = useRef(new Map<string, GeocodeResult[]>())

  const ready = useMemo(() => rows.filter(isReady), [rows])
  const needsWork = rows.length - ready.length
  const allTrips = useMemo(() => [...localTrips, ...trips], [localTrips, trips])
  /** Empty selection means "all of them" — the common case needs no ticking. */
  const targetIds = useMemo(
    () => (picked.size ? [...picked] : rows.map((r) => r.rowId)),
    [picked, rows],
  )

  function applyTags() {
    const tags = bulkTags
      .split(/[,;|]/)
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
    if (!tags.length) return
    const target = new Set(targetIds)
    setRows((prev) =>
      prev.map((r) =>
        target.has(r.rowId) ? { ...r, tags: [...new Set([...r.tags, ...tags])] } : r,
      ),
    )
    setBulkTags('')
  }

  function applyTrip(tripId: string) {
    const target = new Set(targetIds)
    setRows((prev) => prev.map((r) => (target.has(r.rowId) ? { ...r, tripId } : r)))
  }

  async function createTripForImport() {
    const title = newTripTitle.trim()
    if (!title || creatingTrip) return
    setCreatingTrip(true)
    try {
      // Seeded from the sheet's own span, which is what the trip actually was.
      const dated = rows.filter((r) => r.date).map((r) => r.date!.visitedOn).sort()
      const { trip } = await api.createTrip({
        title,
        startDate: dated[0] ?? null,
        endDate: dated[dated.length - 1] ?? null,
      })
      setLocalTrips((prev) => [trip, ...prev])
      setBulkTrip(trip.id)
      applyTrip(trip.id)
      setNewTripTitle('')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create that trip.')
    } finally {
      setCreatingTrip(false)
    }
  }

  function patch(rowId: string, changes: Partial<DraftRow>) {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...changes } : r)))
  }

  // --- reading the file ------------------------------------------------------

  function toDrafts(text: string): { drafts: DraftRow[]; note: string } | { problem: string } {
    const table = parseCsv(text)
    if (!table.length) return { problem: 'That file has no rows in it.' }

    const hasHeader = looksLikeHeader(table[0]!)
    const columns = hasHeader
      ? mapColumns(table[0]!)
      : // No recognisable header: assume the two-column shape the instructions
        // describe, which is the only sensible guess for a bare sheet.
        { ...mapColumns([]), name: 0, date: 1 }

    if (columns.name === -1) {
      return {
        problem:
          'No place column found. Name the first column Place (or Name, or Location) and try again.',
      }
    }

    const body = hasHeader ? table.slice(1) : table
    const cell = (row: string[], idx: number) => (idx === -1 ? '' : (row[idx] ?? '').trim())

    const drafts: DraftRow[] = []
    for (const [i, raw] of body.entries()) {
      const name = cell(raw, columns.name)
      const dateText = cell(raw, columns.date)

      // Separate year/month/day columns are an equally common layout, so they
      // are accepted as a fallback when there is no single date column.
      const date =
        parseFuzzyDate(dateText) ??
        dateFromParts(cell(raw, columns.year), cell(raw, columns.month), cell(raw, columns.day))

      const lat = Number(cell(raw, columns.lat))
      const lng = Number(cell(raw, columns.lng))
      const hasCoords =
        cell(raw, columns.lat) !== '' &&
        cell(raw, columns.lng) !== '' &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lng) <= 180

      const ratingRaw = Number(cell(raw, columns.rating))
      const cityHint = cell(raw, columns.city)
      const countryHint = cell(raw, columns.country)

      drafts.push({
        rowId: `row-${i}`,
        line: i + (hasHeader ? 2 : 1),
        name,
        dateText: dateText || describeParts(raw, columns),
        date,
        cityHint,
        countryHint,
        title: cell(raw, columns.title),
        notes: cell(raw, columns.notes),
        rating: Number.isInteger(ratingRaw) && ratingRaw >= 1 && ratingRaw <= 5 ? ratingRaw : null,
        tags: cell(raw, columns.tags)
          .split(/[,;|]/)
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean),
        tripId: null,

        // A sheet that already carries coordinates needs no lookup at all.
        state: hasCoords ? 'resolved' : 'pending',
        lat: hasCoords ? lat : null,
        lng: hasCoords ? lng : null,
        resolvedLabel: hasCoords
          ? [cityHint, countryHint].filter(Boolean).join(', ') || 'From the file'
          : null,
        cityName: cityHint || null,
        countryName: countryHint || null,
        countryCode: null,
        candidates: [],
        error: null,
      })
    }

    if (!drafts.length) return { problem: 'That file has a header but no rows under it.' }

    const withCoords = drafts.filter((d) => d.lat !== null).length
    const undated = drafts.filter((d) => !d.date).length
    return {
      drafts,
      note:
        `${drafts.length} row${drafts.length === 1 ? '' : 's'}` +
        (withCoords ? ` · ${withCoords} already had coordinates` : '') +
        (undated ? ` · ${undated} with an unreadable date` : ''),
    }
  }

  async function load(text: string) {
    setError(null)
    const parsed = toDrafts(text)
    if ('problem' in parsed) {
      setError(parsed.problem)
      return
    }

    setRows(parsed.drafts)
    setSummary(parsed.note)
    await resolveAll(parsed.drafts)
  }

  async function onFiles(list: FileList | null) {
    const file = list?.[0]
    if (!file) return
    try {
      await load(await file.text())
    } catch {
      setError('That file could not be read.')
    }
  }

  // --- geocoding ------------------------------------------------------------

  /** Serialises lookups so the shared upstream allowance is never exceeded. */
  const nextSlot = useRef(0)
  async function paced<T>(fn: () => Promise<T>): Promise<T> {
    const now = Date.now()
    const wait = Math.max(0, nextSlot.current - now)
    nextSlot.current = Math.max(now, nextSlot.current) + MIN_REQUEST_GAP_MS
    if (wait) await sleep(wait)
    return fn()
  }

  async function lookup(row: DraftRow): Promise<GeocodeResult[]> {
    // City and country from the sheet are sent as part of the query rather than
    // discarded: "Victoria" alone is a dozen places, "Victoria, Seychelles" is
    // one, and the sheet already told us which.
    const query = [row.name, row.cityHint, row.countryHint].filter(Boolean).join(', ')
    const cached = geocodeCache.current.get(query)
    if (cached) return cached

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { results } = await paced(() => api.geocode(query))
        geocodeCache.current.set(query, results)
        return results
      } catch (err) {
        // A 429 means we were still too quick for the upstream service. Waiting
        // it out is the only correct response; failing the row would be a lie.
        if (err instanceof ApiError && err.status === 429 && attempt < 2) {
          await sleep(Math.min((err.retryAfter ?? 5) * 1000, 30_000))
          continue
        }
        throw err
      }
    }
    return []
  }

  function applyCandidate(row: DraftRow, hit: GeocodeResult, candidates: GeocodeResult[]): Partial<DraftRow> {
    return {
      state: 'resolved',
      lat: hit.lat,
      lng: hit.lng,
      resolvedLabel: hit.label,
      // The geocoder's answer wins; the sheet's own hint is the fallback.
      cityName: hit.cityName ?? (row.cityHint || null),
      countryName: hit.countryName ?? (row.countryHint || null),
      countryCode: hit.countryCode,
      candidates,
      error: null,
    }
  }

  /** Resolves every row that still needs coordinates, two at a time. */
  async function resolveAll(drafts: DraftRow[]) {
    const queue = drafts.filter((d) => d.state === 'pending' && d.name.trim())
    if (!queue.length) {
      setStage('review')
      return
    }

    setStage('resolving')
    setProgress({ done: 0, total: queue.length })

    const pending = [...queue]
    const worker = async () => {
      for (;;) {
        const row = pending.shift()
        if (!row) return
        patch(row.rowId, { state: 'resolving' })
        try {
          const results = await lookup(row)
          const hit = results[0]
          patch(
            row.rowId,
            hit
              ? applyCandidate(row, hit, results.slice(0, 6))
              : {
                  state: 'failed',
                  error: 'Nothing matched that name',
                  candidates: [],
                },
          )
        } catch {
          patch(row.rowId, { state: 'failed', error: 'The lookup failed — try that row again' })
        }
        setProgress((p) => ({ ...p, done: p.done + 1 }))
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    setStage('review')
  }

  /** Re-runs one row after its name has been edited. */
  async function retryRow(rowId: string) {
    const row = rows.find((r) => r.rowId === rowId)
    if (!row || !row.name.trim()) return

    patch(rowId, { state: 'resolving', error: null })
    try {
      const results = await lookup(row)
      const hit = results[0]
      patch(
        rowId,
        hit
          ? applyCandidate(row, hit, results.slice(0, 6))
          : { state: 'failed', error: 'Nothing matched that name', candidates: [] },
      )
    } catch {
      patch(rowId, { state: 'failed', error: 'The lookup failed — try again' })
    }
  }

  async function retryAllFailed() {
    const failed = rows.filter((r) => r.state === 'failed' && r.name.trim())
    for (const row of failed) await retryRow(row.rowId)
  }

  // --- writing --------------------------------------------------------------

  async function runImport() {
    const entries: BulkImportEntry[] = ready.map((row) => ({
      rowId: row.rowId,
      name: row.name.trim(),
      lat: row.lat!,
      lng: row.lng!,
      visitedOn: row.date!.visitedOn,
      precision: row.date!.precision,
      title: row.title.trim() || null,
      notes: row.notes.trim() || null,
      rating: row.rating,
      tags: row.tags,
      tripId: row.tripId,
      cityName: row.cityName,
      countryName: row.countryName,
      countryCode: row.countryCode,
    }))
    if (!entries.length) return

    setStage('importing')
    setError(null)
    try {
      const response = await api.importBulk(entries)
      const byRow = new Map(response.results.map((r) => [r.rowId, r]))
      setRows((prev) =>
        prev.map((row) => {
          const result = byRow.get(row.rowId)
          if (!result) return row
          return {
            ...row,
            outcome: result.ok ? 'created' : 'failed',
            outcomeError: result.error,
          }
        }),
      )
      setReport({ created: response.created, failed: response.failed })
      setStage('done')
      onImported()
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `The import failed: ${err.message}`
          : 'The import failed. Some rows may already be in your diary, so check before trying again.',
      )
      setStage('review')
    }
  }

  async function undoImport() {
    if (!window.confirm('Remove every entry that came from a CSV import?')) return
    try {
      await api.undoBulkImport()
      onImported()
      onClose()
    } catch {
      setError('Could not undo the import.')
    }
  }

  // --- template -------------------------------------------------------------

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([CSV_TEMPLATE], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'myworlddiary-template.csv'
    a.click()
    // Revoked on the next tick so the download has certainly started.
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function copyTemplate() {
    try {
      await navigator.clipboard.writeText(CSV_TEMPLATE)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Could not copy — select the example below instead.')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-void/80 backdrop-blur-sm md:items-center">
      <div className="surface flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl md:max-w-3xl md:rounded-2xl">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-dim active:bg-raise"
          >
            <IconX size={22} />
          </button>
          <h2 className="min-w-0 truncate font-semibold">Import a spreadsheet</h2>
          <span className="w-10 shrink-0" />
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-safe">
          {stage === 'pick' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-void/50 p-4 text-sm leading-relaxed text-ink-dim">
                <p className="font-medium text-ink">One row per visit</p>
                <p className="mt-1">
                  A <strong className="text-ink">Place</strong> column and a{' '}
                  <strong className="text-ink">Date</strong> column are all that is required.
                  Everything else is optional: City, Country, Title, Notes, Rating, Tags, and Lat /
                  Lng if you already have them.
                </p>

                <p className="mt-3 font-medium text-ink">Dates can be as vague as the memory</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  <li>
                    <code className="text-accent">13/01/2026</code> or{' '}
                    <code className="text-accent">2026-01-13</code> — an exact day
                  </li>
                  <li>
                    <code className="text-accent">Mar 2019</code> or{' '}
                    <code className="text-accent">03/2019</code> — only the month
                  </li>
                  <li>
                    <code className="text-accent">1998</code> — only the year
                  </li>
                </ul>
                <p className="mt-2 text-xs text-ink-faint">
                  Slashed dates are read day-first, so 03/04/2019 is the 3rd of April. Every row is
                  shown back to you with the date spelled out before anything is saved.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => fileRef.current?.click()}
                  className="tap-target flex flex-1 basis-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3.5 font-medium whitespace-nowrap min-[440px]:basis-0 text-void"
                >
                  <IconTable size={20} />
                  Choose a .csv file
                </button>
                <button
                  onClick={downloadTemplate}
                  className="tap-target flex items-center justify-center gap-2 rounded-xl bg-slate-veil px-4 py-3.5 text-sm active:bg-slate-veil/70"
                >
                  <IconDownload size={19} />
                  Template
                </button>
                <button
                  onClick={copyTemplate}
                  className="tap-target flex items-center justify-center gap-2 rounded-xl bg-slate-veil px-4 py-3.5 text-sm active:bg-slate-veil/70"
                >
                  {copied ? <IconCheck size={19} /> : null}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>

              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv,text/plain"
                className="hidden"
                onChange={(e) => onFiles(e.target.files)}
              />

              <pre className="overflow-x-auto rounded-xl bg-void/60 p-3 text-[11px] leading-relaxed text-ink-faint">
                {CSV_TEMPLATE}
              </pre>

              <details>
                <summary className="cursor-pointer text-sm text-ink-faint">
                  Or paste rows straight from a spreadsheet
                </summary>
                <textarea
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  rows={6}
                  placeholder={'Place,Date\nJantar Mantar,13/01/2026'}
                  className="field mt-2 resize-y font-mono"
                />
                <button
                  onClick={() => load(pasted)}
                  disabled={!pasted.trim()}
                  className="tap-target mt-2 w-full rounded-xl bg-accent/15 py-3 text-sm text-accent disabled:opacity-40"
                >
                  Read pasted rows
                </button>
              </details>

              <button onClick={undoImport} className="w-full py-2 text-sm text-rose/80">
                Undo a previous CSV import
              </button>
            </div>
          )}

          {stage === 'resolving' && (
            <div className="space-y-3 py-10 text-center">
              <div className="grid place-items-center text-accent">
                <IconSpinner size={36} />
              </div>
              <p className="text-sm text-ink-dim">
                Finding coordinates… {progress.done} of {progress.total}
              </p>
              <div className="mx-auto h-1.5 w-56 overflow-hidden rounded-full bg-raise-strong">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-200"
                  style={{
                    width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <p className="mx-auto max-w-sm text-xs leading-relaxed text-ink-faint">
                Paced to stay inside the free geocoder's limits, so a long sheet takes a couple of
                minutes rather than failing half its rows. You can leave this open.
              </p>
            </div>
          )}

          {(stage === 'review' || stage === 'importing') && (
            <div className="space-y-3">
              {summary && <p className="text-sm text-ink-dim">{summary}</p>}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-void/50 px-3 py-2.5 text-sm">
                <span className="flex items-center gap-3">
                  <span className="flex items-center gap-1.5 text-emerald">
                    <IconCheck size={17} />
                    {ready.length} ready
                  </span>
                  {needsWork > 0 && (
                    <span className="flex items-center gap-1.5 text-gold">
                      <IconAlert size={17} />
                      {needsWork} to fix
                    </span>
                  )}
                </span>
                {rows.some((r) => r.state === 'failed') && (
                  <button onClick={retryAllFailed} className="text-accent">
                    Retry all failed
                  </button>
                )}
              </div>

              {/* --- tag and file the whole sheet ---
                  A spreadsheet is almost never a list of unrelated places; it is a
                  trip. Applying a tag or a trip to every row here is the difference
                  between one action and four hundred. With nothing ticked it means
                  all of them, which is the case that matters. */}
              <div className="space-y-2 rounded-xl bg-void/50 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-ink-faint">
                    {picked.size
                      ? `Applying to ${picked.size} ticked ${picked.size === 1 ? 'row' : 'rows'}`
                      : `Applying to all ${rows.length} rows`}
                  </span>
                  <button
                    onClick={() =>
                      setPicked((prev) =>
                        prev.size ? new Set() : new Set(rows.map((r) => r.rowId)),
                      )
                    }
                    className="font-medium text-accent"
                  >
                    {picked.size ? 'Clear ticks' : 'Tick all'}
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    value={bulkTags}
                    onChange={(e) => setBulkTags(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        applyTags()
                      }
                    }}
                    placeholder="Add tags to these rows, comma separated"
                    aria-label="Tags to add"
                    className="field field-sm min-w-0 flex-1"
                  />
                  <button
                    onClick={applyTags}
                    disabled={!bulkTags.trim()}
                    className="shrink-0 rounded-lg bg-accent/15 px-3 text-sm text-accent disabled:opacity-40"
                  >
                    Add
                  </button>
                </div>

                <select
                  value={bulkTrip}
                  onChange={(e) => {
                    setBulkTrip(e.target.value)
                    applyTrip(e.target.value)
                  }}
                  aria-label="File these rows under a trip"
                  className="field field-sm"
                >
                  <option value="">Not part of a trip</option>
                  {allTrips.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>

                <div className="flex gap-2">
                  <input
                    value={newTripTitle}
                    onChange={(e) => setNewTripTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        createTripForImport()
                      }
                    }}
                    placeholder="…or name a new trip for this sheet"
                    aria-label="New trip name"
                    className="field field-sm min-w-0 flex-1"
                  />
                  <button
                    onClick={createTripForImport}
                    disabled={!newTripTitle.trim() || creatingTrip}
                    className="flex shrink-0 items-center gap-1 rounded-lg bg-accent/15 px-3 text-sm text-accent disabled:opacity-40"
                  >
                    {creatingTrip ? <IconSpinner size={15} /> : null}
                    Create
                  </button>
                </div>
              </div>

              <ul className="space-y-2">
                {rows.map((row) => (
                  <ReviewRow
                    key={row.rowId}
                    row={row}
                    tripTitle={
                      row.tripId ? (allTrips.find((t) => t.id === row.tripId)?.title ?? null) : null
                    }
                    picked={picked.has(row.rowId)}
                    onPick={() =>
                      setPicked((prev) => {
                        const next = new Set(prev)
                        if (next.has(row.rowId)) next.delete(row.rowId)
                        else next.add(row.rowId)
                        return next
                      })
                    }
                    onChange={(changes) => patch(row.rowId, changes)}
                    onRetry={() => retryRow(row.rowId)}
                    onRemove={() =>
                      setRows((prev) => prev.filter((r) => r.rowId !== row.rowId))
                    }
                  />
                ))}
              </ul>

              {rows.length === 0 && (
                <p className="py-6 text-center text-sm text-ink-faint">
                  Every row was removed. Close this and start again.
                </p>
              )}

              <button
                onClick={runImport}
                disabled={!ready.length || stage === 'importing'}
                className="tap-target sticky bottom-0 w-full rounded-xl bg-accent py-3.5 font-medium text-void disabled:opacity-40"
              >
                {stage === 'importing'
                  ? 'Importing…'
                  : `Import ${ready.length} ${ready.length === 1 ? 'place' : 'places'}`}
              </button>
              {needsWork > 0 && stage === 'review' && (
                <p className="text-center text-xs text-ink-faint">
                  The {needsWork} row{needsWork === 1 ? '' : 's'} still marked amber will be left
                  out. Fix or remove them to include them.
                </p>
              )}
            </div>
          )}

          {stage === 'done' && report && (
            <div className="space-y-4">
              <div className="space-y-2 py-4 text-center">
                <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald/15 text-emerald">
                  <IconCheck size={30} />
                </div>
                <p className="text-lg font-medium">
                  Saved {report.created} {report.created === 1 ? 'entry' : 'entries'} to your diary.
                </p>
                {report.failed > 0 && (
                  <p className="text-sm text-rose">
                    {report.failed} row{report.failed === 1 ? '' : 's'} were rejected — listed below.
                  </p>
                )}
              </div>

              <ul className="space-y-1.5">
                {rows
                  .filter((r) => r.outcome)
                  .map((row) => (
                    <li
                      key={row.rowId}
                      className="flex items-center gap-2.5 rounded-lg bg-void/40 px-3 py-2 text-sm"
                    >
                      <span
                        className={row.outcome === 'created' ? 'text-emerald' : 'text-rose'}
                        aria-hidden
                      >
                        {row.outcome === 'created' ? (
                          <IconCheck size={17} />
                        ) : (
                          <IconAlert size={17} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{row.name}</span>
                      <span className="shrink-0 text-xs text-ink-faint">
                        {row.outcome === 'created'
                          ? row.date
                            ? describeFuzzyDate(row.date)
                            : 'saved'
                          : (row.outcomeError ?? 'rejected')}
                      </span>
                    </li>
                  ))}
              </ul>

              <button
                onClick={onClose}
                className="tap-target w-full rounded-xl bg-accent py-3.5 font-medium text-void"
              >
                See them on the globe
              </button>
              <button onClick={undoImport} className="w-full py-2 text-sm text-rose/80">
                Undo this import
              </button>
            </div>
          )}

          {error && (
            <p role="alert" className="mt-4 text-sm leading-relaxed text-rose">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * One editable row on the review screen.
 *
 * Name and date are live inputs rather than a read-only list with a separate
 * edit mode: the whole point of the screen is that a wrong row is corrected
 * where you noticed it, in the place you were already looking.
 */
function ReviewRow({
  row,
  tripTitle,
  picked,
  onPick,
  onChange,
  onRetry,
  onRemove,
}: {
  row: DraftRow
  tripTitle: string | null
  picked: boolean
  onPick: () => void
  onChange: (changes: Partial<DraftRow>) => void
  onRetry: () => void
  onRemove: () => void
}) {
  const problem = rowProblem(row)
  const busy = row.state === 'resolving'

  const tone = busy
    ? 'border-line'
    : problem
      ? 'border-gold/40 bg-gold/5'
      : 'border-emerald/25 bg-emerald/5'

  return (
    <li className={`rounded-xl border ${tone} p-3`}>
      <div className="flex items-start gap-2.5">
        <label className="mt-1.5 grid h-8 w-6 shrink-0 cursor-pointer place-items-center">
          <input
            type="checkbox"
            checked={picked}
            onChange={onPick}
            aria-label={`Tick row ${row.line} for bulk changes`}
            className="h-[16px] w-[16px] accent-[var(--color-accent)]"
          />
        </label>

        <span className="mt-2 shrink-0" aria-hidden>
          {busy ? (
            <span className="text-ink-faint">
              <IconSpinner size={18} />
            </span>
          ) : problem ? (
            <span className="text-gold">
              <IconAlert size={18} />
            </span>
          ) : (
            <span className="text-emerald">
              <IconCheck size={18} />
            </span>
          )}
        </span>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            <input
              value={row.name}
              onChange={(e) => onChange({ name: e.target.value })}
              onBlur={() => {
                // Editing the name invalidates whatever was resolved from the
                // old one, so re-resolve rather than keep stale coordinates.
                if (row.name.trim() && row.state === 'failed') onRetry()
              }}
              placeholder="Place name"
              aria-label={`Place name, row ${row.line}`}
              className="field field-sm min-w-0 flex-[2] font-medium"
            />
            <input
              value={row.dateText}
              onChange={(e) =>
                onChange({ dateText: e.target.value, date: parseFuzzyDate(e.target.value) })
              }
              placeholder="Date"
              aria-label={`Date, row ${row.line}`}
              className={`field field-sm min-w-0 flex-1 `}
            />
          </div>

          <p className="truncate text-xs text-ink-faint">
            <span className="text-ink-dim">Row {row.line}</span>
            {row.date ? ` · ${describeFuzzyDate(row.date)}` : ''}
            {row.resolvedLabel ? ` · ${row.resolvedLabel}` : ''}
            {row.lat !== null && row.lng !== null
              ? ` · ${row.lat.toFixed(3)}, ${row.lng.toFixed(3)}`
              : ''}
          </p>

          {/* What the bulk actions above have done to this row. */}
          {(row.tags.length > 0 || tripTitle) && (
            <p className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {tripTitle && (
                <span className="rounded-full bg-accent/15 px-2 py-0.5 text-accent">
                  {tripTitle}
                </span>
              )}
              {row.tags.map((tag) => (
                <span key={tag} className="rounded-full bg-raise-strong px-2 py-0.5 text-ink-dim">
                  {tag}
                </span>
              ))}
            </p>
          )}

          {problem && !busy && (
            <p className="flex flex-wrap items-center gap-2 text-xs text-gold">
              {problem}
              {row.name.trim() && row.lat === null && (
                <button onClick={onRetry} className="underline underline-offset-2">
                  Look it up again
                </button>
              )}
            </p>
          )}

          {/* A picker only earns its space when the geocoder was genuinely
              unsure — one candidate is not a choice. */}
          {row.candidates.length > 1 && (
            <select
              aria-label={`Which place, row ${row.line}`}
              value={`${row.lat},${row.lng}`}
              onChange={(e) => {
                const hit = row.candidates.find((c) => `${c.lat},${c.lng}` === e.target.value)
                if (!hit) return
                onChange({
                  lat: hit.lat,
                  lng: hit.lng,
                  resolvedLabel: hit.label,
                  cityName: hit.cityName,
                  countryName: hit.countryName,
                  countryCode: hit.countryCode,
                  state: 'resolved',
                  error: null,
                })
              }}
              className="field field-sm w-full truncate text-ink-dim"
            >
              {row.candidates.map((c) => (
                <option key={`${c.lat},${c.lng}`} value={`${c.lat},${c.lng}`}>
                  {c.label}
                </option>
              ))}
            </select>
          )}
        </div>

        <button
          onClick={onRemove}
          aria-label={`Remove row ${row.line}: ${row.name || 'unnamed'}`}
          title="Remove this row"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink-faint active:bg-raise-strong active:text-rose"
        >
          <IconX size={19} />
        </button>
      </div>
    </li>
  )
}

/**
 * Describes a date assembled from separate year/month/day columns, so the input
 * box on the review screen is not blank for a row that does in fact have a date.
 */
function describeParts(raw: string[], columns: ReturnType<typeof mapColumns>): string {
  const parts = [columns.day, columns.month, columns.year]
    .map((idx) => (idx === -1 ? '' : (raw[idx] ?? '').trim()))
    .filter(Boolean)
  return parts.join('/')
}

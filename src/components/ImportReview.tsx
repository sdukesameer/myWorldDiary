import { useRef, useState } from 'react'
import { api, IMPORT_PART } from '@/lib/api'
import { clusterPoints, parseFiles } from '@/lib/takeout'
import type { TakeoutCluster } from '@/lib/takeout'
import { IconCheck, IconSpinner, IconX } from '@/components/icons'

type Stage = 'pick' | 'parsing' | 'naming' | 'review' | 'importing' | 'done'

interface ImportReviewProps {
  onClose: () => void
  onImported: () => void
}

/** Reverse geocoding is rate-limited upstream; three at a time is polite and still quick. */
const CONCURRENCY = 3

/**
 * Google Takeout import.
 *
 * Nothing is written until you have seen every candidate entry and confirmed
 * it. A blind bulk insert of a decade of photo metadata would be very hard to
 * unpick afterwards, so the review screen is the point of the feature rather
 * than a formality.
 */
export default function ImportReview({ onClose, onImported }: ImportReviewProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [stage, setStage] = useState<Stage>('pick')
  const [clusters, setClusters] = useState<TakeoutCluster[]>([])
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [summary, setSummary] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ created: number; skipped: number } | null>(null)

  async function onFiles(fileList: FileList | null) {
    if (!fileList?.length) return
    setStage('parsing')
    setError(null)

    const parsed = await parseFiles([...fileList])
    if (!parsed.points.length) {
      setError(
        `Read ${parsed.filesRead} file${parsed.filesRead === 1 ? '' : 's'}, but none had location data. ` +
          'Photo sidecars are the .json files sitting next to each image in the Takeout export.',
      )
      setStage('pick')
      return
    }

    const grouped = clusterPoints(parsed.points)
    setSummary(
      `${parsed.points.length} located photo${parsed.points.length === 1 ? '' : 's'} → ` +
        `${grouped.length} candidate visit${grouped.length === 1 ? '' : 's'}` +
        (parsed.filesWithoutLocation ? ` · ${parsed.filesWithoutLocation} had no location` : ''),
    )
    setClusters(grouped)

    // Turn coordinates into place names before you are asked to approve them —
    // "28.6271, 77.2166" is not something anyone can make a decision about.
    setStage('naming')
    setProgress({ done: 0, total: grouped.length })

    const queue = [...grouped.entries()]
    const named = [...grouped]

    async function worker() {
      for (;;) {
        const next = queue.shift()
        if (!next) return
        const [i, cluster] = next
        try {
          const { results } = await api.reverseGeocode(cluster.lat, cluster.lng)
          const hit = results[0]
          if (hit) {
            named[i] = {
              ...cluster,
              name: hit.name,
              cityName: hit.cityName,
              countryName: hit.countryName,
              countryCode: hit.countryCode,
            }
          }
        } catch {
          /* leave it unnamed; the row stays editable */
        }
        setProgress((p) => ({ ...p, done: p.done + 1 }))
        setClusters([...named])
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    setClusters([...named])
    setStage('review')
  }

  async function runImport() {
    const chosen = clusters.filter((c) => c.include)
    if (!chosen.length) return

    setStage('importing')
    setError(null)
    let created = 0
    let skipped = 0
    try {
      // In parts, so a long history cannot run into the server's time limit.
      for (let i = 0; i < chosen.length; i += IMPORT_PART) {
        const res = await fetch('/api/import/takeout', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            entries: chosen.slice(i, i + IMPORT_PART).map((c) => ({
              name: c.name ?? `${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}`,
              lat: c.lat,
              lng: c.lng,
              date: c.date,
              cityName: c.cityName,
              countryName: c.countryName,
              countryCode: c.countryCode,
              photoCount: c.photoCount,
            })),
          }),
        })
        if (!res.ok) throw new Error(await res.text())
        const body = await res.json()
        created += body.created
        skipped += body.skipped?.length ?? 0
      }
      setResult({ created, skipped })
      setStage('done')
      onImported()
    } catch {
      setError(
        created
          ? `The import stopped after ${created} entries, which are in your diary. Undo the import before trying again, or they will be added twice.`
          : 'The import failed. Some entries may already be in your diary, so check before trying again.',
      )
      if (created) onImported()
      setStage('review')
    }
  }

  async function undoImport() {
    if (!window.confirm('Remove every entry that was imported from Takeout?')) return
    await fetch('/api/import/takeout', { method: 'DELETE', credentials: 'same-origin' })
    onImported()
    onClose()
  }

  const selected = clusters.filter((c) => c.include).length

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-void/80 backdrop-blur-sm md:items-center">
      <div className="surface flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl md:max-w-2xl md:rounded-2xl">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-ink-dim active:bg-raise"
          >
            <IconX size={22} />
          </button>
          <h2 className="min-w-0 truncate font-semibold">Import from Google Takeout</h2>
          <span className="w-10 shrink-0" />
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-safe">
          {stage === 'pick' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-void/50 p-4 text-sm leading-relaxed text-ink-dim">
                <p className="mb-2 font-medium text-ink">Why this instead of connecting Google Photos?</p>
                <p>
                  Google removed the API scope that let apps read your library in March 2025, and
                  it deliberately strips GPS coordinates from what remains. Takeout is the one
                  export that still contains both where and when — so this reads that instead.
                </p>
                <p className="mt-3 font-medium text-ink">How to get it</p>
                <ol className="mt-1 list-decimal space-y-1 pl-4">
                  <li>
                    Go to{' '}
                    <a
                      href="https://takeout.google.com"
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-accent underline-offset-2 hover:underline"
                    >
                      takeout.google.com
                    </a>{' '}
                    and export <strong>Google Photos</strong> only.
                  </li>
                  <li>Unzip it when it arrives.</li>
                  <li>
                    Select the <code className="text-accent">.json</code> files below — they sit
                    next to each photo. Your images are never read or uploaded.
                  </li>
                </ol>
              </div>

              <button
                onClick={() => fileRef.current?.click()}
                className="tap-target w-full rounded-xl bg-accent py-3.5 font-medium text-void"
              >
                Choose Takeout .json files
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                multiple
                className="hidden"
                onChange={(e) => onFiles(e.target.files)}
              />

              <button onClick={undoImport} className="w-full py-2 text-sm text-rose/80">
                Undo a previous Takeout import
              </button>
            </div>
          )}

          {stage === 'parsing' && <Busy label="Reading photo metadata…" />}

          {stage === 'naming' && (
            <Busy
              label={`Looking up place names… ${progress.done} of ${progress.total}`}
              percent={progress.total ? (progress.done / progress.total) * 100 : 0}
            />
          )}

          {(stage === 'review' || stage === 'importing') && (
            <div className="space-y-3">
              <p className="text-sm text-ink-dim">{summary}</p>
              <div className="flex items-center justify-between text-sm">
                <span className="text-ink-faint">
                  {selected} of {clusters.length} selected
                </span>
                <button
                  onClick={() =>
                    setClusters((cs) => {
                      const allOn = cs.every((c) => c.include)
                      return cs.map((c) => ({ ...c, include: !allOn }))
                    })
                  }
                  className="text-accent"
                >
                  Toggle all
                </button>
              </div>

              <ul className="space-y-2">
                {clusters.map((cluster, i) => (
                  <li
                    key={cluster.id}
                    className={`flex items-center gap-3 rounded-xl bg-void/40 p-3 transition-opacity ${
                      cluster.include ? '' : 'opacity-40'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={cluster.include}
                      aria-label={`Include ${cluster.name ?? cluster.date}`}
                      onChange={(e) =>
                        setClusters((cs) =>
                          cs.map((c, j) => (i === j ? { ...c, include: e.target.checked } : c)),
                        )
                      }
                      className="h-5 w-5 shrink-0 accent-[var(--color-accent)]"
                    />
                    <div className="min-w-0 flex-1">
                      <input
                        value={cluster.name ?? ''}
                        placeholder={`${cluster.lat.toFixed(3)}, ${cluster.lng.toFixed(3)}`}
                        onChange={(e) =>
                          setClusters((cs) =>
                            cs.map((c, j) => (i === j ? { ...c, name: e.target.value } : c)),
                          )
                        }
                        className="w-full truncate rounded bg-transparent font-medium outline-none focus:bg-raise"
                      />
                      <p className="truncate text-xs text-ink-faint">
                        {cluster.date} · {cluster.photoCount} photo
                        {cluster.photoCount === 1 ? '' : 's'}
                        {cluster.cityName ? ` · ${cluster.cityName}` : ''}
                        {cluster.countryName ? `, ${cluster.countryName}` : ''}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>

              <button
                onClick={runImport}
                disabled={!selected || stage === 'importing'}
                className="tap-target w-full rounded-xl bg-accent py-3.5 font-medium text-void disabled:opacity-40"
              >
                {stage === 'importing' ? 'Importing…' : `Import ${selected} ${selected === 1 ? 'entry' : 'entries'}`}
              </button>
            </div>
          )}

          {stage === 'done' && result && (
            <div className="space-y-4 py-6 text-center">
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald/15 text-emerald">
                <IconCheck size={30} />
              </div>
              <p className="font-medium">
                Added {result.created} {result.created === 1 ? 'entry' : 'entries'} to your diary.
              </p>
              {result.skipped > 0 && (
                <p className="text-sm text-ink-faint">{result.skipped} were skipped as incomplete.</p>
              )}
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
            <p role="alert" className="mt-4 text-sm text-rose">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function Busy({ label, percent }: { label: string; percent?: number }) {
  return (
    <div className="space-y-3 py-10 text-center">
      <div className="grid place-items-center text-accent">
        <IconSpinner size={36} />
      </div>
      <p className="text-sm text-ink-dim">{label}</p>
      {percent !== undefined && (
        <div className="mx-auto h-1 w-48 overflow-hidden rounded-full bg-raise-strong">
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-200"
            style={{ width: `${percent}%` }}
          />
        </div>
      )}
    </div>
  )
}

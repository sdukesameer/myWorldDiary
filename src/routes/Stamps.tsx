import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAtlas } from '@/hooks/useAtlas'
import { UnauthorizedError } from '@/lib/api'
import { formatVisitDate } from '@/lib/atlas'
import { flagEmoji } from '@/lib/geo'
import {
  collectStamps,
  shareOrDownload,
  stampFilename,
  stampSheetSvg,
  stampSpec,
  stampSvg,
  svgDataUrl,
  svgToPng,
} from '@/lib/stamps'
import type { StampSpec } from '@/lib/stamps'
import { IconChevronLeft, IconDownload, IconGlobe, IconShare, IconSpinner, IconX } from '@/components/icons'

type Kind = 'countries' | 'cities'

const PAPER = '#f4ecd8'

interface StampsProps {
  onLocked: () => void
}

/**
 * Your passport's visa pages: one ink stamp for every country, and every city,
 * you have a memory in. Tap one to see it large and share it as a picture.
 */
export default function StampsRoute({ onLocked }: StampsProps) {
  const { index, isLoading, error } = useAtlas()
  const [kind, setKind] = useState<Kind>('countries')
  /** One year's stamps, or null for all of them. */
  const [picked, setPicked] = useState<number | null>(null)
  const [open, setOpen] = useState<StampSpec | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    if (error instanceof UnauthorizedError) onLocked()
  }, [error, onLocked])

  const all = useMemo(() => {
    if (!index) return null
    const { countries, cities, years } = collectStamps(index, picked)
    return { countries: countries.map(stampSpec), cities: cities.map(stampSpec), years }
  }, [index, picked])

  // A year whose last trip has just been deleted or redated.
  useEffect(() => {
    if (all && picked !== null && !all.years.includes(picked)) setPicked(null)
  }, [all, picked])

  const specs = all?.[kind] ?? []

  const images = useMemo(() => new Map(specs.map((s) => [s.subject.key, svgDataUrl(stampSvg(s))])), [specs])

  useEffect(() => {
    if (!note) return
    const t = window.setTimeout(() => setNote(null), 3500)
    return () => window.clearTimeout(t)
  }, [note])

  const exportImage = useCallback(async (svg: string, filename: string, text: string, scale: number, id: string) => {
    setBusy(id)
    try {
      const png = await svgToPng(svg, scale, PAPER)
      const outcome = await shareOrDownload(png, filename, text)
      if (outcome === 'downloaded') setNote('Saved to your downloads')
    } catch {
      setNote('Could not make the picture. Try again.')
    } finally {
      setBusy(null)
    }
  }, [])

  const shareSheet = () => {
    if (!specs.length) return
    const svg = stampSheetSvg(specs, {
      title: `${kind === 'countries' ? 'Countries' : 'Cities'}${picked ? ` ${picked}` : ''}`,
      subtitle: `${specs.length} STAMP${specs.length === 1 ? '' : 'S'}`,
    })
    // Keep the long side of the PNG under ~4,000 px: big enough to look sharp
    // on a phone, small enough for every share target to accept.
    const longSide = Math.max(...(svg.match(/viewBox="0 0 (\d+) (\d+)"/)?.slice(1).map(Number) ?? [1000]))
    const scale = Math.max(0.5, Math.min(2, 4000 / longSide))
    const filename = `passport-${kind}${picked ? `-${picked}` : ''}.png`
    const text = `My passport${picked ? ` in ${picked}` : ''}: ${specs.length} ${kind}`
    void exportImage(svg, filename, text, scale, 'sheet')
  }

  if (isLoading || !all) {
    return (
      <div className="grid h-dvh place-items-center bg-void">
        <div className="text-accent" role="status" aria-label="Loading">
          <IconSpinner size={40} />
        </div>
      </div>
    )
  }

  return (
    <div className="h-dvh overflow-y-auto overscroll-contain bg-void pt-safe px-safe pb-nav">
      <div className="mx-auto max-w-4xl">
        <header className="sticky top-0 z-10 flex items-center gap-2 bg-void/85 px-3 py-2.5 backdrop-blur-xl md:pt-6">
          <Link
            to="/passport"
            aria-label="Back to passport"
            className="grid h-11 w-11 place-items-center rounded-full text-ink-dim active:bg-raise"
          >
            <IconChevronLeft size={22} />
          </Link>
          <h1 className="font-display mr-auto text-2xl font-semibold">Stamps</h1>
          <button
            onClick={shareSheet}
            disabled={!specs.length || busy !== null}
            className="btn btn-soft"
            title="Share every stamp on this page as one picture"
          >
            {busy === 'sheet' ? <IconSpinner size={18} /> : <IconShare size={18} />}
            <span>Share page</span>
          </button>
        </header>

        <div className="px-4">
          {all.years.length > 0 && <YearRibbon years={all.years} value={picked} onChange={setPicked} />}

          <div role="tablist" aria-label="Stamps for" className="mb-4 inline-flex rounded-full bg-raise p-1">
            {(['countries', 'cities'] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={kind === k}
                onClick={() => setKind(k)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium capitalize transition ${
                  kind === k ? 'bg-accent text-void' : 'text-ink-dim'
                }`}
              >
                {k} <span className="opacity-70">{all[k].length}</span>
              </button>
            ))}
          </div>

          {specs.length === 0 ? (
            <div className="card p-8 text-center text-ink-dim">
              {picked ? (
                <p className="font-display text-lg text-ink">
                  No {kind === 'countries' ? 'country' : 'city'} stamps in {picked}
                </p>
              ) : (
                <>
                  <p className="font-display text-lg text-ink">No stamps yet</p>
                  <p className="mt-1 text-sm">Add a memory on the globe and its {kind === 'countries' ? 'country' : 'city'} gets a stamp here.</p>
                  <Link to="/?add=1" className="btn btn-primary mt-4 inline-flex">Add a memory</Link>
                </>
              )}
            </div>
          ) : (
            <div
              className="grid grid-cols-2 gap-1 rounded-3xl p-3 shadow-[inset_0_0_60px_rgba(90,67,32,0.18)] sm:grid-cols-3 md:grid-cols-4 md:p-5"
              style={{ background: PAPER }}
            >
              {specs.map((spec, i) => (
                <button
                  key={spec.subject.key}
                  onClick={() => setOpen(spec)}
                  className="animate-rise group flex flex-col items-center rounded-2xl p-1 outline-offset-2 transition hover:bg-black/[0.04] focus-visible:outline-2 focus-visible:outline-[#1d4a9c]"
                  style={{ animationDelay: `${Math.min(i, 20) * 30}ms` }}
                >
                  <img
                    src={images.get(spec.subject.key)}
                    alt={`${spec.subject.name} stamp, ${picked ? 'visited' : 'first visited'} ${formatVisitDate(spec.subject.firstOn, spec.subject.firstPrecision)}`}
                    className="aspect-square w-full transition-transform group-hover:scale-[1.04] group-active:scale-95"
                    loading="lazy"
                    draggable={false}
                  />
                  <span className="-mt-1 max-w-full truncate px-1 text-xs font-medium text-[#5a4a30]">
                    {flagEmoji(spec.subject.countryCode ?? '')} {spec.subject.name}
                  </span>
                </button>
              ))}
            </div>
          )}

          <p className="mt-4 pb-6 text-center text-xs text-ink-faint">
            Each stamp is dated with your first visit{picked ? ` in ${picked}` : ''}. Its ink colour tells the continent.
          </p>
        </div>
      </div>

      {open && (
        <StampSheet
          spec={open}
          year={picked}
          busy={busy === open.subject.key}
          onClose={() => setOpen(null)}
          onExport={() =>
            void exportImage(
              stampSvg(open),
              stampFilename(open.subject),
              `${open.subject.name} — stamped ${formatVisitDate(open.subject.firstOn, open.subject.firstPrecision)}`,
              4,
              open.subject.key,
            )
          }
        />
      )}

      {note && (
        <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[var(--nav-h)] z-[60] flex justify-center px-3 pb-safe md:left-[var(--rail-w)]">
          <p className="glass mb-3 rounded-full px-4 py-2 text-sm">{note}</p>
        </div>
      )}
    </div>
  )
}

/** Round year buttons, latest first, on a strip that scrolls sideways as they add up. */
function YearRibbon({
  years,
  value,
  onChange,
}: {
  years: number[]
  value: number | null
  onChange: (year: number | null) => void
}) {
  return (
    <div
      role="group"
      aria-label="Stamps from"
      className="-mx-4 mb-2 flex gap-2 overflow-x-auto overscroll-x-contain px-4 pt-1 pb-3 [scrollbar-width:thin]"
    >
      {[null, ...years].map((year) => (
        <button
          key={year ?? 'all'}
          aria-pressed={value === year}
          onClick={(e) => {
            onChange(year)
            // Brings a half-hidden year fully in, and its neighbour into reach.
            e.currentTarget.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' })
          }}
          className={`grid h-14 w-14 shrink-0 place-items-center rounded-full border text-sm font-semibold tabular-nums transition active:scale-95 ${
            value === year ? 'border-accent bg-accent text-void' : 'border-line bg-raise text-ink-dim'
          }`}
        >
          {year ?? 'All'}
        </button>
      ))}
    </div>
  )
}

function StampSheet({
  spec,
  year,
  busy,
  onClose,
  onExport,
}: {
  spec: StampSpec
  year: number | null
  busy: boolean
  onClose: () => void
  onExport: () => void
}) {
  const s = spec.subject
  const closeRef = useRef<HTMLButtonElement>(null)
  const src = useMemo(() => svgDataUrl(stampSvg(spec)), [spec])
  const canShareFiles = typeof navigator !== 'undefined' && 'canShare' in navigator

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${s.name} stamp`}
        className="animate-rise w-full max-w-md overflow-hidden rounded-t-3xl bg-deep pb-safe shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative p-6" style={{ background: PAPER }}>
          <button
            ref={closeRef}
            onClick={onClose}
            aria-label="Close"
            className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full text-[#5a4a30] hover:bg-black/5"
          >
            <IconX size={20} />
          </button>
          <img src={src} alt="" className="mx-auto aspect-square w-full max-w-[19rem]" />
        </div>
        <div className="space-y-4 p-5">
          <div>
            <p className="eyebrow">{s.kind === 'country' ? 'Country' : s.countryName ?? 'City'}</p>
            <h2 className="font-display text-2xl font-semibold">
              {flagEmoji(s.countryCode ?? '')} {s.name}
            </h2>
            <p className="mt-1 text-sm text-ink-dim">
              {year ? 'Stamped' : 'First stamped'} {formatVisitDate(s.firstOn, s.firstPrecision)} · {s.visits} {s.visits === 1 ? 'memory' : 'memories'}
              {s.kind === 'country' && s.cities > 0 && ` · ${s.cities} ${s.cities === 1 ? 'city' : 'cities'}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={onExport} disabled={busy} className="btn btn-primary flex-1">
              {busy ? <IconSpinner size={18} /> : canShareFiles ? <IconShare size={18} /> : <IconDownload size={18} />}
              <span>{canShareFiles ? 'Share stamp' : 'Download PNG'}</span>
            </button>
            <Link to={`/?place=${encodeURIComponent(s.placeId)}`} className="btn btn-soft">
              <IconGlobe size={18} />
              <span>On globe</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

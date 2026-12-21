import { useEffect, useState } from 'react'
import type { GlobeTier } from '@/lib/atlas'
import { flagEmoji } from '@/lib/geo'
import { IconCheck, IconChevronDown, IconTag, IconX } from '@/components/icons'

/** What the globe is narrowed to: everything, one tier of dots, or one city. */
export type Show =
  | { kind: 'all' }
  | { kind: 'tier'; tier: Exclude<GlobeTier, 'spots'> }
  | { kind: 'city'; key: string }

export interface CityOption {
  key: string
  name: string
  countryCode: string | null
  countryName: string
  places: number
}

interface ShowFilterProps {
  show: Show
  onShowChange: (show: Show) => void
  cities: CityOption[]
  /** Every tag in the diary, most-used first, with its count. */
  tags: { tag: string; count: number }[]
  tag: string | null
  onTagChange: (tag: string | null) => void
}

const MODES = [
  { id: 'all', label: 'Everything' },
  { id: 'countries', label: 'Countries' },
  { id: 'cities', label: 'Cities' },
] as const

/**
 * "Show only": countries, cities, one city, one tag.
 *
 * Collapsed to a single button until used, because the globe's chrome is already
 * dense and most sessions do not filter. Once something is picked the button says
 * what is applied, with a cross beside it to clear the lot.
 */
export default function ShowFilter({ show, onShowChange, cities, tags, tag, onTagChange }: ShowFilterProps) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!cities.length && !tags.length) return null

  const mode = show.kind === 'tier' ? show.tier : show.kind
  const city = show.kind === 'city' ? cities.find((c) => c.key === show.key) : undefined
  const showLabel = city?.name ?? (show.kind === 'tier' ? MODES.find((m) => m.id === show.tier)!.label : null)
  const label = [showLabel, tag && `#${tag}`].filter(Boolean).join(' · ')

  const byCountry = new Map<string, CityOption[]>()
  for (const c of cities) {
    const list = byCountry.get(c.countryName)
    if (list) list.push(c)
    else byCountry.set(c.countryName, [c])
  }

  return (
    <div className="pointer-events-auto relative shrink-0">
      <div className={`glass flex h-12 items-center rounded-xl ${open || label ? 'text-accent' : 'text-ink-faint'}`}>
        <button
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={label ? `Showing only ${label}. Change filter` : 'Choose what to show'}
          title="Show only…"
          className="flex h-12 min-w-12 items-center justify-center gap-2 px-3 active:scale-95"
        >
          <IconTag size={label ? 20 : 24} />
          {label && <span className="max-w-20 truncate text-sm font-medium sm:max-w-44">{label}</span>}
        </button>
        {label && (
          <button
            onClick={() => {
              onShowChange({ kind: 'all' })
              onTagChange(null)
              setOpen(false)
            }}
            aria-label="Clear filter"
            className="grid h-12 w-9 place-items-center pr-2 active:scale-95"
          >
            <IconX size={17} />
          </button>
        )}
      </div>

      {open && (
        <>
          {/* Tapping anywhere else closes it, including on the globe. */}
          <button
            aria-hidden
            tabIndex={-1}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-10 cursor-default"
          />
          <div className="glass absolute bottom-14 left-0 z-20 max-h-[min(28rem,60dvh)] w-72 overflow-y-auto rounded-xl p-2">
            <p className="px-1 pb-1.5 text-[11px] tracking-wide text-ink-faint uppercase">Show only</p>

            <div role="group" aria-label="Level of detail" className="flex rounded-lg bg-raise p-1">
              {MODES.map(({ id, label: text }) => (
                <button
                  key={id}
                  aria-pressed={mode === id}
                  onClick={() => {
                    onShowChange(id === 'all' ? { kind: 'all' } : { kind: 'tier', tier: id })
                    setOpen(false)
                  }}
                  className={`flex-1 rounded-md px-1 py-2 text-[13px] font-medium ${
                    mode === id ? 'bg-accent text-void' : 'text-ink-dim'
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>

            {cities.length > 0 && (
              /* A native select: it is a proper wheel on iOS for free, and copes
                 with a list that only ever gets longer. */
              <label
                className={`relative mt-2 flex items-center gap-2 rounded-lg bg-raise px-3 py-2.5 text-sm focus-within:outline-2 focus-within:outline-accent ${
                  city ? 'text-accent' : 'text-ink'
                }`}
              >
                <span className="min-w-0 flex-1 truncate">
                  {city ? `${flagEmoji(city.countryCode)} ${city.name}` : 'Choose a city'}
                </span>
                <IconChevronDown size={16} />
                <select
                  aria-label="Show one city"
                  value={city?.key ?? ''}
                  onChange={(e) => {
                    onShowChange(e.target.value ? { kind: 'city', key: e.target.value } : { kind: 'all' })
                    setOpen(false)
                  }}
                  className="absolute inset-0 w-full cursor-pointer opacity-0"
                >
                  <option value="">All cities</option>
                  {[...byCountry].map(([country, list]) => (
                    <optgroup key={country} label={country}>
                      {list.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.name} ({c.places})
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            )}

            {tags.length > 0 && (
              <>
                <p className="px-1 pt-3 pb-1 text-[11px] tracking-wide text-ink-faint uppercase">Tag</p>
                <ul>
                  {tags.map(({ tag: t, count }) => (
                    <li key={t}>
                      <button
                        aria-pressed={t === tag}
                        onClick={() => {
                          onTagChange(t === tag ? null : t)
                          setOpen(false)
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm active:bg-raise ${
                          t === tag ? 'text-accent' : ''
                        }`}
                      >
                        <span className="min-w-0 flex-1 truncate">{t}</span>
                        <span className="shrink-0 text-[12px] text-ink-faint">{count}</span>
                        {t === tag && <IconCheck size={15} />}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}

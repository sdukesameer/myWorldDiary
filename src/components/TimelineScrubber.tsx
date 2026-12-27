import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { startRafLoop } from '@/lib/viewport'
import { IconChevronDown, IconPause, IconPlay } from '@/components/icons'

interface TimelineScrubberProps {
  /** Every year in the diary, ascending. Used for the picker. */
  allYears: number[]
  /** The years present in the current view — the slider's own range. */
  years: number[]
  /** Unix seconds cutoff, or null for "show everything". */
  value: number | null
  onChange: (cutoff: number | null) => void
  /** The single year being shown, or null for all time. */
  year: number | null
  onYearChange: (year: number | null) => void
}

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000
/** Seconds of wall clock per year of travel when playing back. */
const PLAY_SECONDS_PER_YEAR = 1.8

function endOfYear(year: number): number {
  return Math.floor(Date.UTC(year, 11, 31, 23, 59, 59) / 1000)
}

/**
 * Replays your life on the map.
 *
 * Dragging sets a cutoff timestamp which MapGlobe applies as a MapLibre filter
 * — the work happens on the GPU at render time, so scrubbing stays smooth on a
 * phone no matter how many places are in the diary.
 */
export default function TimelineScrubber({
  allYears,
  years,
  value,
  onChange,
  year,
  onYearChange,
}: TimelineScrubberProps) {
  const first = years[0] ?? new Date().getUTCFullYear()
  const last = years[years.length - 1] ?? first
  const [playing, setPlaying] = useState(false)
  const valueRef = useRef(value)
  // A layout effect, so the next animation frame always steps from this value.
  useLayoutEffect(() => {
    valueRef.current = value
  }, [value])

  const min = Math.floor(Date.UTC(first, 0, 1) / 1000)
  const max = endOfYear(last)
  const current = value ?? max

  useEffect(() => {
    if (!playing) return

    const stop = startRafLoop((deltaMs) => {
      // Wall-clock paced, so playback runs at the same speed on a 120Hz
      // ProMotion display as on a 60Hz one.
      const step = (deltaMs / (PLAY_SECONDS_PER_YEAR * 1000)) * (YEAR_MS / 1000)
      const next = (valueRef.current ?? min) + step
      if (next >= max) {
        onChange(null)
        setPlaying(false)
        return
      }
      onChange(next)
    })

    return stop
  }, [playing, min, max, onChange])

  function togglePlay() {
    if (playing) {
      setPlaying(false)
      return
    }
    // Restart from the beginning when the timeline is already at its end.
    if (value === null || value >= max) onChange(min)
    setPlaying(true)
  }

  const label =
    value === null
      ? 'All time'
      : new Date(current * 1000).toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
        })

  const progress = ((current - min) / Math.max(max - min, 1)) * 100

  return (
    <div className="glass pointer-events-auto rounded-2xl px-3 py-2.5">
      <div className="flex items-center gap-3">
        <button
          onClick={togglePlay}
          aria-label={playing ? 'Pause playback' : 'Play through the years'}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent/20 text-accent active:bg-accent/35"
        >
          {playing ? <IconPause size={24} /> : <IconPlay size={24} />}
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            {/* The label *is* the control.
                Scrubbing answers "what had I seen by then" — it is cumulative, so
                by 2026 the globe holds twenty years at once. Picking a year answers
                the other question: what did I do *that* year, and nothing else. Both
                are wanted, so the reading of the current state doubles as the way to
                switch between them. A native select, because it is the one picker
                that becomes a proper wheel on iOS for free. */}
            <label className="relative flex min-w-0 items-center gap-1 font-medium text-ink">
              <span className="truncate">{year ? String(year) : label}</span>
              <span aria-hidden className="shrink-0 text-ink-faint">
                <IconChevronDown size={13} />
              </span>
              <select
                value={year ?? 'all'}
                aria-label="Show all time, or one year"
                onChange={(e) => {
                  setPlaying(false)
                  const next = e.target.value
                  onChange(null)
                  onYearChange(next === 'all' ? null : Number(next))
                }}
                className="absolute inset-0 cursor-pointer opacity-0"
              >
                <option value="all">All time</option>
                {allYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>

            <button
              onClick={() => {
                setPlaying(false)
                onChange(null)
                onYearChange(null)
              }}
              className={`-my-2 shrink-0 py-2 text-ink-faint transition-opacity ${
                value === null && year === null ? 'opacity-0' : 'opacity-100'
              }`}
              aria-hidden={value === null && year === null}
              tabIndex={value === null && year === null ? -1 : 0}
            >
              Reset
            </button>
          </div>

          <input
            type="range"
            min={min}
            max={max}
            step={86400}
            value={current}
            aria-label="Travel timeline"
            onChange={(e) => {
              setPlaying(false)
              const next = Number(e.target.value)
              onChange(next >= max ? null : next)
            }}
            className="mt-1 h-6 w-full cursor-pointer appearance-none bg-transparent
              [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full
              [&::-webkit-slider-runnable-track]:bg-raise-strong
              [&::-webkit-slider-thumb]:mt-[-7px] [&::-webkit-slider-thumb]:h-[18px]
              [&::-webkit-slider-thumb]:w-[18px] [&::-webkit-slider-thumb]:appearance-none
              [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-accent
              [&::-webkit-slider-thumb]:shadow-lg
              [&::-moz-range-thumb]:h-[18px] [&::-moz-range-thumb]:w-[18px]
              [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0
              [&::-moz-range-thumb]:bg-accent"
            style={{
              // Fills the track behind the thumb so the years already covered read as "travelled".
              background: `linear-gradient(to right, color-mix(in oklab, var(--color-accent) 55%, transparent) ${progress}%, transparent ${progress}%)`,
              backgroundSize: '100% 4px',
              backgroundPosition: '0 11px',
              backgroundRepeat: 'no-repeat',
            }}
          />

          <div className="flex justify-between text-[11px] text-ink-faint">
            <span>{year ? 'Jan' : first}</span>
            <span>{year ? 'Dec' : last}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

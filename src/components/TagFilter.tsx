import { useState } from 'react'
import { IconChevronRight, IconTag, IconX } from '@/components/icons'

interface TagFilterProps {
  /** Every tag in the diary, most-used first, with its count. */
  tags: { tag: string; count: number }[]
  active: string | null
  onChange: (tag: string | null) => void
}

/**
 * Filters the globe down to one tag.
 *
 * Collapsed to a single button until used, because the globe's chrome is already
 * dense and most sessions do not filter. Once a tag is picked the button becomes
 * the filter itself — showing what is applied and how to clear it — rather than
 * leaving a separate "filtering by beach" notice somewhere else on screen.
 */
export default function TagFilter({ tags, active, onChange }: TagFilterProps) {
  const [open, setOpen] = useState(false)
  if (!tags.length) return null

  if (active) {
    return (
      <button
        onClick={() => onChange(null)}
        title={`Showing only #${active} — tap to clear`}
        className="glass pointer-events-auto flex h-12 shrink-0 items-center gap-2 rounded-xl px-3 text-accent active:scale-95"
      >
        <IconTag size={20} />
        <span className="max-w-24 truncate text-sm font-medium">{active}</span>
        <IconX size={17} />
      </button>
    )
  }

  return (
    <div className="pointer-events-auto relative">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Filter by tag"
        title="Filter by tag"
        className={`glass grid h-12 w-12 place-items-center rounded-xl active:scale-95 ${
          open ? 'text-accent' : 'text-ink-faint'
        }`}
      >
        <IconTag size={24} />
      </button>

      {open && (
        <>
          {/* Tapping anywhere else closes it, including on the globe. */}
          <button
            aria-hidden
            tabIndex={-1}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-10 cursor-default"
          />
          <div className="glass absolute bottom-14 left-0 z-20 max-h-72 w-56 overflow-y-auto rounded-xl p-1.5">
            <p className="px-2 py-1.5 text-[11px] tracking-wide text-ink-faint uppercase">
              Show only
            </p>
            <ul>
              {tags.map(({ tag, count }) => (
                <li key={tag}>
                  <button
                    onClick={() => {
                      onChange(tag)
                      setOpen(false)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm active:bg-raise"
                  >
                    <span className="min-w-0 flex-1 truncate">{tag}</span>
                    <span className="shrink-0 text-[12px] text-ink-faint">{count}</span>
                    <IconChevronRight size={15} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  )
}

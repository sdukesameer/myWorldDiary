import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import type { AtlasIndex } from '@/lib/atlas'
import { collectStamps, stampSpec, stampSvg, svgDataUrl } from '@/lib/stamps'
import { IconChevronRight } from '@/components/icons'

/** The newest few country stamps, as a teaser for the full stamps page. */
export default function StampStrip({ index }: { index: AtlasIndex }) {
  const { countries, cities } = useMemo(() => collectStamps(index), [index])
  const recent = useMemo(
    () =>
      countries
        .slice(-8)
        .reverse()
        .map((s) => ({ key: s.key, name: s.name, src: svgDataUrl(stampSvg(stampSpec(s))) })),
    [countries],
  )
  if (!recent.length) return null

  return (
    <section aria-labelledby="stamps-h">
      <Link to="/stamps" className="mb-2 flex items-baseline gap-2">
        <h2 id="stamps-h" className="font-display text-xl font-semibold">Stamps</h2>
        <span className="text-sm text-ink-dim">
          {countries.length} {countries.length === 1 ? 'country' : 'countries'} · {cities.length}{' '}
          {cities.length === 1 ? 'city' : 'cities'}
        </span>
        <span className="ml-auto flex shrink-0 items-center text-sm font-medium text-accent">
          See all <IconChevronRight size={16} />
        </span>
      </Link>
      <Link
        to="/stamps"
        aria-label="Open your stamps"
        className="flex gap-1 overflow-x-auto rounded-3xl bg-[#f4ecd8] p-3 shadow-[inset_0_0_50px_rgba(90,67,32,0.18)] [scrollbar-width:none]"
      >
        {recent.map((s) => (
          <img key={s.key} src={s.src} alt={`${s.name} stamp`} className="h-28 w-28 shrink-0" draggable={false} />
        ))}
      </Link>
    </section>
  )
}

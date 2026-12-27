/**
 * Passport stamps: one ink stamp per country (and per city) you have been to.
 *
 * Each stamp is generated as a self-contained SVG string rather than as React
 * elements, for one reason: the same markup is what you see on screen *and*
 * what is exported as a PNG to share. An SVG rendered through <img> (or onto a
 * canvas) cannot load web fonts or run scripts, so the stamps use system serif
 * and typewriter faces, which suit rubber stamps anyway, and every piece of
 * text is XML-escaped (place names come from you and from the geocoder).
 *
 * Everything about a stamp's look (shape, ink, tilt, wording) is derived
 * from a hash of its subject, so a country's stamp is the same every time and
 * on every device, and two neighbouring stamps rarely look alike.
 */
import type { AtlasPlace } from '@shared/types'
import type { AtlasIndex } from './atlas'
import { knownCityAt, visitedCities } from './cityGroups'
import type { CityGroup } from './cityGroups'
import { haversineKm } from './geo'
import { continentOf } from './continents'
import type { Continent } from './continents'

export type StampShape = 'circle' | 'oval' | 'rect' | 'octagon'

export interface StampSubject {
  kind: 'country' | 'city'
  /** Stable key: the country code, or the city group's key. */
  key: string
  /** The big name on the stamp. */
  name: string
  countryCode: string | null
  countryName: string | null
  /** Earliest visit, as stored (YYYY-MM-DD) with its precision. */
  firstOn: string
  firstPrecision: 'day' | 'month' | 'year'
  visits: number
  /** Countries only: distinct cities seen there. */
  cities: number
  /** A place to open on the globe from the stamp. */
  placeId: string
}

export interface StampSpec {
  subject: StampSubject
  shape: StampShape
  ink: string
  /** Degrees, -9..9. */
  rotate: number
  /** "ARRIVAL", "ENTRY"... flavour text. */
  label: string
  seed: number
}

/* ------------------------------------------------------------------------ */

/** FNV-1a: small, fast, and stable across platforms. */
export function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Ink by continent: the colours real border stamps tend to come in. */
const INK: Record<Continent | 'unknown', string> = {
  Asia: '#b4232c',
  Europe: '#1d4a9c',
  Africa: '#1b6e46',
  'North America': '#5b2f9a',
  'South America': '#b5520f',
  Oceania: '#0d6f80',
  Antarctica: '#3d4f66',
  unknown: '#3d4f66',
}

const COUNTRY_SHAPES: StampShape[] = ['circle', 'oval', 'octagon', 'circle', 'rect', 'oval']
const LABELS = ['ARRIVAL', 'ENTRY', 'ADMITTED', 'IMMIGRATION', 'ARRIVED', 'VISITOR']

export function stampSpec(subject: StampSubject): StampSpec {
  const h = hash(subject.key)
  return {
    subject,
    shape: subject.kind === 'city' ? (h % 3 === 0 ? 'octagon' : 'rect') : COUNTRY_SHAPES[h % COUNTRY_SHAPES.length]!,
    ink: INK[continentOf(subject.countryCode) ?? 'unknown'],
    rotate: ((h >>> 8) % 19) - 9,
    label: LABELS[(h >>> 4) % LABELS.length]!,
    seed: h % 1000,
  }
}

/* ------------------------------------------------------------------------ */

/** How near your home pin a place has to be to be home, away from any known city. */
const HOME_KM = 30

/**
 * The city your home pin is in, if you have set one.
 *
 * Only a pin you marked as home counts. The app can also guess a home from where
 * you have most entries, but a wrong guess here would hide a real trip. For the
 * same reason a city across the border, or a big one near a home outside it, is
 * somewhere you travel to and keeps its stamp.
 */
function homeCityKey(index: AtlasIndex, cityOf: Map<string, CityGroup>): string | null {
  const home = index.payload.pins.find((p) => p.isHome)
  if (!home) return null

  const near = [...cityOf]
    .map(([placeId, group]) => ({ group, km: haversineKm(home, index.placesById.get(placeId)!) }))
    .filter(({ km }) => km <= HOME_KM)
    .sort((a, b) => a.km - b.km)
  // A pin can lack a country; then the nearest place you have been says which.
  const countryCode = home.countryCode ?? near[0]?.group.countryCode ?? null

  const city = knownCityAt({ lat: home.lat, lng: home.lng, countryCode })
  if (city) return city.key
  return near.find(({ group }) => !group.known && group.countryCode === countryCode)?.group.key ?? null
}

/**
 * Everything you have stamps for, oldest first.
 *
 * Cities are grouped by distance rather than by `cityName`: see cityGroups.ts. The
 * city you live in gets no stamp, because nobody stamps your passport for going home.
 *
 * With a `year`, only that year's visits count, and each stamp carries its first
 * date in that year. `years` always lists every year with a trip, latest first.
 */
export function collectStamps(
  index: AtlasIndex,
  year: number | null = null,
): { countries: StampSubject[]; cities: StampSubject[]; years: number[] } {
  type Acc = { first: { on: string; precision: StampSubject['firstPrecision']; place: AtlasPlace }; visits: number; cities: Set<string> }
  const countries = new Map<string, Acc>()
  const cities = new Map<string, Acc & { name: string; code: string | null; countryName: string | null }>()

  const cityOf = visitedCities(index)
  const homeKey = homeCityKey(index, cityOf)
  const years = new Set<number>()

  for (const v of index.chronological) {
    const place = v.place
    const group = cityOf.get(place.id)
    const atHome = homeKey !== null && group?.key === homeKey
    const city = atHome ? undefined : group
    const visitYear = Number(v.visitedOn.slice(0, 4))
    if (!atHome) years.add(visitYear)
    if (year !== null && visitYear !== year) continue

    const touch = <T extends Acc>(map: Map<string, T>, key: string, make: () => T) => {
      let a = map.get(key)
      if (!a) map.set(key, (a = make()))
      a.visits += 1
      return a
    }
    const first = { on: v.visitedOn, precision: v.precision, place }

    if (place.countryCode) {
      const a = touch(countries, place.countryCode, () => ({ first, visits: 0, cities: new Set<string>() }))
      if (city) a.cities.add(city.key)
    }
    if (city) {
      touch(cities, city.key, () => ({
        first,
        visits: 0,
        cities: new Set<string>(),
        name: city.name,
        code: place.countryCode,
        countryName: place.countryName,
      }))
    }
  }

  return {
    years: [...years].sort((a, b) => b - a),
    countries: [...countries.entries()].map(([code, a]) => ({
      kind: 'country' as const,
      key: code,
      name: a.first.place.countryName ?? code,
      countryCode: code,
      countryName: a.first.place.countryName,
      firstOn: a.first.on,
      firstPrecision: a.first.precision,
      visits: a.visits,
      cities: a.cities.size,
      placeId: a.first.place.id,
    })),
    cities: [...cities.entries()].map(([key, a]) => ({
      kind: 'city' as const,
      key,
      name: a.name,
      countryCode: a.code,
      countryName: a.countryName,
      firstOn: a.first.on,
      firstPrecision: a.first.precision,
      visits: a.visits,
      cities: 0,
      placeId: a.first.place.id,
    })),
  }
}

/* ------------------------------------------------------------------------ */

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

export function stampDate(on: string, precision: StampSubject['firstPrecision']): string {
  const [y, m, d] = on.split('-')
  if (precision === 'year' || !m) return y ?? on
  const mon = MONTHS[Number(m) - 1] ?? m
  return precision === 'month' ? `${mon} ${y}` : `${d} ${mon} ${y}`
}

export function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!)
}

/**
 * Font size (and, for long names, a squeeze) that fits `text` into `room` px.
 *
 * Shrinking alone cannot fit "THIRUVANANTHAPURAM" legibly, so below `min` the
 * text keeps `min` and is compressed to the room with textLength, as a real
 * stamp maker would set it in a condensed face.
 */
function fit(text: string, room: number, max: number, min: number, perChar: number, spacing: number): string {
  const width = (size: number) => text.length * size * perChar + Math.max(0, text.length - 1) * spacing
  const size = Math.max(min, Math.min(max, (room - Math.max(0, text.length - 1) * spacing) / Math.max(1, text.length * perChar)))
  const squeeze = width(size) > room ? ` textLength="${room}" lengthAdjust="spacingAndGlyphs"` : ''
  return `font-size="${size.toFixed(1)}" letter-spacing="${spacing}"${squeeze}`
}

const SERIF = "Georgia, 'Times New Roman', serif"
const MONO = "'Courier New', Courier, monospace"
const PLANE =
  'M0-7 1.2-2.2 7-0.2V1.3L1.2.1.8 4.3 2.6 5.6V6.7L0 5.9-2.6 6.7V5.6L-.8 4.3-1.2.1-7 1.3V-.2L-1.2-2.2Z'

/**
 * One stamp as an SVG document, 240x240 units.
 *
 * `id` namespaces the filter and path ids, so many stamps can share a page.
 */
export function stampSvg(spec: StampSpec, id = `s${spec.seed}`): string {
  const { subject, shape, ink, rotate, label, seed } = spec
  const name = subject.name.toUpperCase()
  const date = stampDate(subject.firstOn, subject.firstPrecision)
  const code = escapeXml((subject.countryCode ?? '··').toUpperCase())
  const footer =
    subject.kind === 'country'
      ? subject.cities > 1
        ? `${subject.cities} CITIES · ${subject.visits} VISIT${subject.visits === 1 ? '' : 'S'}`
        : `${subject.visits} VISIT${subject.visits === 1 ? '' : 'S'}`
      : (subject.countryName ?? '').toUpperCase()

  let body = ''
  if (shape === 'circle' || shape === 'oval') {
    const rx = 108
    const ry = shape === 'circle' ? 108 : 84
    // Text bands: the top line's glyphs grow outward from its baseline, the
    // bottom line's grow inward, so the two baselines sit at different radii.
    const top = { rx: rx - 24, ry: ry - 24 }
    const bot = { rx: rx - 13, ry: ry - 13 }
    const arcLen = Math.round(Math.PI * Math.min(top.rx, top.ry) * 0.9)
    const botLen = Math.round(Math.PI * Math.min(bot.rx, bot.ry) * 0.7)
    body = `
  <ellipse cx="120" cy="120" rx="${rx}" ry="${ry}" fill="none" stroke="${ink}" stroke-width="5"/>
  <ellipse cx="120" cy="120" rx="${rx - 9}" ry="${ry - 9}" fill="none" stroke="${ink}" stroke-width="1.4"/>
  <ellipse cx="120" cy="120" rx="${rx - 34}" ry="${ry - 34}" fill="none" stroke="${ink}" stroke-width="1.4"/>
  <path id="${id}-t" d="M${120 - top.rx},120 A${top.rx},${top.ry} 0 0 1 ${120 + top.rx},120" fill="none"/>
  <path id="${id}-b" d="M${120 - bot.rx},120 A${bot.rx},${bot.ry} 0 0 0 ${120 + bot.rx},120" fill="none"/>
  <text font-family="${SERIF}" font-weight="700" ${fit(name, arcLen, 19, 12, 0.74, 1.5)} fill="${ink}" text-anchor="middle">
    <textPath href="#${id}-t" xlink:href="#${id}-t" startOffset="50%">${escapeXml(name)}</textPath>
  </text>
  <text font-family="${MONO}" font-weight="700" ${fit(footer, botLen, 11, 8, 0.62, 1)} fill="${ink}" text-anchor="middle">
    <textPath href="#${id}-b" xlink:href="#${id}-b" startOffset="50%">${escapeXml(footer)}</textPath>
  </text>
  <path d="${PLANE}" transform="translate(120 ${shape === 'circle' ? 72 : 84}) rotate(45) scale(1.5)" fill="${ink}"/>
  <text x="120" y="${shape === 'circle' ? 132 : 130}" font-family="${SERIF}" font-weight="700" font-size="40" fill="${ink}" text-anchor="middle">${code}</text>
  <text x="120" y="${shape === 'circle' ? 152 : 147}" font-family="${MONO}" font-weight="700" font-size="12" letter-spacing="1" fill="${ink}" text-anchor="middle">${escapeXml(date)}</text>
  ${shape === 'circle' ? `<text x="120" y="167" font-family="${MONO}" font-size="8.5" letter-spacing="2" fill="${ink}" text-anchor="middle">${label}</text>` : ''}`
  } else {
    // Rectangular and octagonal stamps read in straight lines.
    const frame =
      shape === 'rect'
        ? `<rect x="16" y="44" width="208" height="152" rx="10" fill="none" stroke="${ink}" stroke-width="5"/>
  <rect x="25" y="53" width="190" height="134" rx="5" fill="none" stroke="${ink}" stroke-width="1.4"/>`
        : `<polygon points="70,30 170,30 220,80 220,160 170,210 70,210 20,160 20,80" fill="none" stroke="${ink}" stroke-width="5"/>
  <polygon points="74,40 166,40 210,84 210,156 166,200 74,200 30,156 30,84" fill="none" stroke="${ink}" stroke-width="1.4"/>`
    const room = shape === 'rect' ? 176 : 160
    body = `
  ${frame}
  <text x="120" y="${shape === 'rect' ? 74 : 66}" font-family="${MONO}" font-weight="700" font-size="10" letter-spacing="3" fill="${ink}" text-anchor="middle">${label} · ${code}</text>
  <line x1="${shape === 'rect' ? 36 : 44}" y1="${shape === 'rect' ? 82 : 76}" x2="${shape === 'rect' ? 204 : 196}" y2="${shape === 'rect' ? 82 : 76}" stroke="${ink}" stroke-width="1.2"/>
  <text x="120" y="126" font-family="${SERIF}" font-weight="700" ${fit(name, room, 30, 15, 0.74, 1)} fill="${ink}" text-anchor="middle">${escapeXml(name)}</text>
  <path d="${PLANE}" transform="translate(${shape === 'rect' ? 196 : 186} ${shape === 'rect' ? 166 : 172}) rotate(${(seed % 60) + 15}) scale(1.3)" fill="${ink}"/>
  <text x="120" y="152" font-family="${MONO}" font-weight="700" font-size="13" letter-spacing="1.5" fill="${ink}" text-anchor="middle">${escapeXml(date)}</text>
  <text x="120" y="${shape === 'rect' ? 176 : 180}" font-family="${MONO}" ${fit(footer, room - 40, 9.5, 7.5, 0.62, 1.5)} fill="${ink}" text-anchor="middle">${escapeXml(footer)}</text>`
  }

  // Worn rubber: speckles knocked out of the ink, and edges roughened a touch.
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 240 240" width="240" height="240">
<defs>
  <filter id="${id}-ink" x="-5%" y="-5%" width="110%" height="110%">
    <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${seed}" result="n"/>
    <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -3.2 2.35" result="mask"/>
    <feComposite in="SourceGraphic" in2="mask" operator="in" result="speckled"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed="${seed + 7}" result="w"/>
    <feDisplacementMap in="speckled" in2="w" scale="2.2" xChannelSelector="R" yChannelSelector="G"/>
  </filter>
</defs>
<g filter="url(#${id}-ink)" opacity="0.92" transform="rotate(${rotate} 120 120)">${body}
</g>
</svg>`
}

/* ------------------------------------------------------------------------ */

/**
 * A whole passport page of stamps, ready to share: cream paper, a heading, and
 * the stamps scattered in a loose grid as they would be after years of travel.
 */
export function stampSheetSvg(specs: StampSpec[], opts: { title: string; subtitle: string; columns?: number }): string {
  const cols = opts.columns ?? (specs.length <= 4 ? 2 : specs.length <= 9 ? 3 : 4)
  const cell = 250
  const padX = 50
  const headerH = 150
  const rows = Math.max(1, Math.ceil(specs.length / cols))
  const width = padX * 2 + cols * cell
  const height = headerH + rows * cell + 90

  const stamps = specs
    .map((spec, i) => {
      const h = hash(`${spec.subject.key}:sheet`)
      const x = padX + (i % cols) * cell + ((h % 21) - 10)
      const y = headerH + Math.floor(i / cols) * cell + (((h >>> 5) % 21) - 10)
      // Nested <svg> keeps each stamp's own coordinate system and ids.
      const inner = stampSvg(spec, `k${i}`).replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
      return `<svg x="${x}" y="${y}" width="${cell}" height="${cell}" viewBox="0 0 240 240">${inner}</svg>`
    })
    .join('\n')

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
<defs>
  <filter id="paper"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="4"/><feColorMatrix type="matrix" values="0 0 0 0 0.45  0 0 0 0 0.38  0 0 0 0 0.25  0 0 0 0.09 0"/></filter>
  <radialGradient id="vig" cx="0.5" cy="0.45" r="0.75"><stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#5a4320" stop-opacity="0.18"/></radialGradient>
</defs>
<rect width="100%" height="100%" fill="#f4ecd8"/>
<rect width="100%" height="100%" filter="url(#paper)"/>
<rect width="100%" height="100%" fill="url(#vig)"/>
<line x1="${padX}" x2="${width - padX}" y1="120" y2="120" stroke="#c9b48a" stroke-width="1"/>
<text x="${padX}" y="68" font-family="${MONO}" font-size="15" letter-spacing="6" fill="#8a7550">PASSPORT · VISAS</text>
<text x="${padX}" y="104" font-family="${SERIF}" font-weight="700" font-size="34" fill="#3b2f1c">${escapeXml(opts.title)}</text>
<text x="${width - padX}" y="104" font-family="${MONO}" font-size="14" letter-spacing="1" fill="#8a7550" text-anchor="end">${escapeXml(opts.subtitle)}</text>
${stamps}
<text x="${width / 2}" y="${height - 34}" font-family="${MONO}" font-size="12" letter-spacing="4" fill="#a8946c" text-anchor="middle">MY WORLD DIARY</text>
</svg>`
}

/* ------------------------------------------------------------------------ */

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/**
 * Rasterises an SVG string to a PNG blob at `scale`x. `background` paints
 * behind it, since a transparent stamp shared to a dark chat is invisible.
 */
export async function svgToPng(svg: string, scale = 3, background?: string): Promise<Blob> {
  const img = new Image()
  img.decoding = 'async'
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('Could not draw the stamp'))
      img.src = url
    })
    const w = img.naturalWidth || 240
    const h = img.naturalHeight || 240
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    const ctx = canvas.getContext('2d')!
    if (background) {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not export the image'))), 'image/png'),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Shares an image through the phone's share sheet (WhatsApp, Instagram,
 * Messages…) where the browser supports sharing files; otherwise downloads it.
 * Resolves to what happened, so the caller can say so.
 */
export async function shareOrDownload(blob: Blob, filename: string, text: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: 'image/png' })
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: text, text })
      return 'shared'
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled'
      // Anything else (permissions, an unsupported target): fall through to download.
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return 'downloaded'
}

export function stampFilename(subject: StampSubject): string {
  const slug = subject.name
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase()
  return `stamp-${slug || subject.key.toLowerCase()}.png`
}

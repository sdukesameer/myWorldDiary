import type { DatePrecision } from '@shared/types'

/**
 * CSV reading for the bulk import wizard.
 *
 * Hand-rolled rather than pulled from npm: a spreadsheet of place names and
 * dates needs quoted fields, embedded commas and newlines, and nothing else —
 * which is about eighty lines — while the popular parsers are 40KB+ and this
 * bundle is downloaded over mobile data behind a passcode screen.
 *
 * Everything here runs in the browser. A file is never uploaded; only the
 * handful of fields you approve on the review screen are ever sent.
 */

/** Delimiters worth guessing between. Semicolons come from European Excel. */
const DELIMITERS = [',', ';', '\t'] as const

/**
 * Picks the delimiter by counting candidates outside quoted regions on the
 * header line. Sniffing the whole file is slower and no more accurate, and
 * counting inside quotes is what makes naive detection pick `,` for a
 * semicolon file whose first cell is `"Paris, France"`.
 */
function detectDelimiter(text: string): string {
  const firstLine = text.slice(0, text.search(/\r?\n/) === -1 ? text.length : text.search(/\r?\n/))

  let best = ','
  let bestCount = 0
  for (const d of DELIMITERS) {
    let count = 0
    let inQuotes = false
    for (const ch of firstLine) {
      if (ch === '"') inQuotes = !inQuotes
      else if (ch === d && !inQuotes) count++
    }
    if (count > bestCount) {
      bestCount = count
      best = d
    }
  }
  return best
}

/**
 * Parses CSV text into rows of raw cell strings.
 *
 * Blank lines are dropped, `""` inside a quoted field becomes a literal quote,
 * and both CRLF and LF line endings are accepted — Excel on Windows produces
 * the former and nothing else in this app would ever see it.
 */
export function parseCsv(text: string): string[][] {
  // A BOM is invisible but would otherwise become part of the first header
  // name, so "Place" silently fails to match and every row loses its name.
  const input = text.replace(/^﻿/, '')
  const delimiter = detectDelimiter(input)

  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  const endField = () => {
    row.push(field)
    field = ''
  }
  const endRow = () => {
    endField()
    // A trailing newline yields one empty cell; that is not a record.
    if (row.some((c) => c.trim() !== '')) rows.push(row)
    row = []
  }

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!

    if (inQuotes) {
      if (ch !== '"') {
        field += ch
        continue
      }
      if (input[i + 1] === '"') {
        field += '"'
        i++
      } else {
        inQuotes = false
      }
      continue
    }

    if (ch === '"' && field === '') {
      inQuotes = true
    } else if (ch === delimiter) {
      endField()
    } else if (ch === '\n') {
      endRow()
    } else if (ch !== '\r') {
      field += ch
    }
  }

  // Whatever is left when the text runs out is the final record.
  if (field !== '' || row.length) endRow()

  return rows
}

/** Which column of the sheet holds what. -1 means "not present". */
export interface ColumnMap {
  name: number
  date: number
  year: number
  month: number
  day: number
  city: number
  country: number
  lat: number
  lng: number
  title: number
  notes: number
  rating: number
  tags: number
}

/**
 * Header aliases, checked in order. Longer, more specific names come first so
 * `country` is not claimed by a rule that only looked for "c".
 */
const ALIASES: Record<keyof ColumnMap, string[]> = {
  name: ['place', 'placename', 'name', 'location', 'destination', 'spot', 'where'],
  date: ['visitedon', 'visited', 'date', 'when', 'dates', 'datevisited'],
  year: ['year', 'yr'],
  month: ['month', 'mon'],
  day: ['day', 'dayofmonth'],
  city: ['city', 'town', 'cityname'],
  country: ['country', 'countryname', 'nation'],
  lat: ['lat', 'latitude'],
  lng: ['lng', 'lon', 'long', 'longitude'],
  title: ['title', 'memory', 'summary', 'headline'],
  notes: ['notes', 'note', 'description', 'details', 'comment', 'comments'],
  rating: ['rating', 'stars', 'score'],
  tags: ['tags', 'tag', 'labels', 'categories'],
}

const normaliseHeader = (h: string) => h.trim().toLowerCase().replace(/[\s_\-.]/g, '')

/**
 * Maps a header row onto known fields.
 *
 * Matching is exact against a normalised name rather than a substring test:
 * `substring` would let "country" match the `name` alias "name"… it does not,
 * but "placename" vs "name" and "datevisited" vs "date" both do collide that
 * way, and the wrong column silently becomes the date.
 */
export function mapColumns(header: string[]): ColumnMap {
  const normalised = header.map(normaliseHeader)
  const taken = new Set<number>()

  const find = (aliases: string[]): number => {
    for (const alias of aliases) {
      const idx = normalised.indexOf(alias)
      if (idx !== -1 && !taken.has(idx)) {
        taken.add(idx)
        return idx
      }
    }
    return -1
  }

  return {
    name: find(ALIASES.name),
    date: find(ALIASES.date),
    year: find(ALIASES.year),
    month: find(ALIASES.month),
    day: find(ALIASES.day),
    city: find(ALIASES.city),
    country: find(ALIASES.country),
    lat: find(ALIASES.lat),
    lng: find(ALIASES.lng),
    title: find(ALIASES.title),
    notes: find(ALIASES.notes),
    rating: find(ALIASES.rating),
    tags: find(ALIASES.tags),
  }
}

/** True when a header row looks like headers rather than the first record. */
export function looksLikeHeader(row: string[]): boolean {
  const map = mapColumns(row)
  return map.name !== -1 || map.date !== -1 || (map.year !== -1 && map.month !== -1)
}

const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]

/** "Sep", "sept", "09", "9" -> 9. Returns 0 when it is not a month. */
function monthNumber(raw: string): number {
  const s = raw.trim().toLowerCase()
  if (!s) return 0

  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s)
    return n >= 1 && n <= 12 ? n : 0
  }

  const idx = MONTH_NAMES.findIndex((m) => m.startsWith(s.slice(0, 3)))
  return idx === -1 ? 0 : idx + 1
}

export interface FuzzyDate {
  /** Always a full ISO date; anchored to the 1st when the day is unknown. */
  visitedOn: string
  precision: DatePrecision
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Days in a month, so 31 February is rejected rather than rolled into March. */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function build(year: number, month: number, day: number, precision: DatePrecision): FuzzyDate | null {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) return null
  if (precision === 'year') return { visitedOn: `${year}-01-01`, precision }

  if (month < 1 || month > 12) return null
  if (precision === 'month') return { visitedOn: `${year}-${pad(month)}-01`, precision }

  if (day < 1 || day > daysInMonth(year, month)) return null
  return { visitedOn: `${year}-${pad(month)}-${pad(day)}`, precision: 'day' }
}

/**
 * Reads whatever date a person actually typed into a spreadsheet.
 *
 * The precision comes out of how much was written: "2019" is a year, "Mar 2019"
 * is a month, "2019-03-14" is a day. That mirrors the fuzzy dates the diary
 * already stores, so an import does not have to invent a January 1st for a
 * memory that was only ever "sometime in 2019".
 *
 * Slash-separated dates are read **day first** (14/03/2019), matching how the
 * app displays every date it owns. Ambiguous rows are shown back to you on the
 * review screen with the interpretation spelled out, so 03/04 being the 3rd of
 * April is visible and correctable before anything is written.
 */
export function parseFuzzyDate(raw: string): FuzzyDate | null {
  const s = raw.trim()
  if (!s) return null

  // ISO-ish, the unambiguous case: 2019-03-14, 2019/03/14, 2019-03, 2019.
  const iso = s.match(/^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?$/)
  if (iso) {
    const year = Number(iso[1])
    if (iso[3]) return build(year, Number(iso[2]), Number(iso[3]), 'day')
    if (iso[2]) return build(year, Number(iso[2]), 1, 'month')
    return build(year, 1, 1, 'year')
  }

  // Day-first numeric: 14/03/2019, 14-3-2019, and 03/2019 (month and year).
  // The middle group allows four digits so "03/2019" matches at all — with
  // `\d{1,2}` there the whole pattern failed and a month/year cell was dropped.
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,4})(?:[-/.](\d{2,4}))?$/)
  if (dmy) {
    if (dmy[3]) {
      const year = expandYear(Number(dmy[3]), dmy[3].length)
      return build(year, Number(dmy[2]), Number(dmy[1]), 'day')
    }
    // Two parts only: read as month/year, since a day without a year cannot be
    // stored at all and "3/2019" is by far the more common way to write it.
    const year = Number(dmy[2])
    if (year >= 1000) return build(year, Number(dmy[1]), 1, 'month')
    return null
  }

  // Named months, either order: "March 2019", "14 March 2019", "Mar 14, 2019".
  // Hyphens and slashes separate here too ("Mar-2019"); the purely numeric
  // forms were already claimed by the branches above, so this cannot steal one.
  const words = s.split(/[\s,\-/]+/).filter(Boolean)
  if (words.length >= 2 && words.length <= 3) {
    let year = 0
    let month = 0
    let day = 0
    for (const word of words) {
      const bare = word.replace(/(st|nd|rd|th)$/i, '')
      if (/^\d{4}$/.test(bare)) year = Number(bare)
      else if (/^\d{1,2}$/.test(bare)) day = Number(bare)
      else if (!month) month = monthNumber(bare)
    }
    if (year && month) return build(year, month, day || 1, day ? 'day' : 'month')
  }

  return null
}

/** 24 -> 2024, 99 -> 1999. Two-digit years are read the way Excel reads them. */
function expandYear(value: number, digits: number): number {
  if (digits >= 3) return value
  return value <= 69 ? 2000 + value : 1900 + value
}

/**
 * Assembles a date from separate year / month / day columns.
 *
 * A sheet kept as three columns is common when the data was typed over years,
 * and its precision falls out naturally: only a year filled in means only a
 * year is known.
 */
export function dateFromParts(
  yearRaw: string,
  monthRaw: string,
  dayRaw: string,
): FuzzyDate | null {
  const year = Number(yearRaw.trim())
  if (!Number.isInteger(year) || year < 1000) return null

  const month = monthNumber(monthRaw)
  if (!month) return build(year, 1, 1, 'year')

  const day = Number(dayRaw.trim())
  if (!Number.isInteger(day) || day < 1) return build(year, month, 1, 'month')

  return build(year, month, day, 'day')
}

/** How a `FuzzyDate` is shown back on the review screen. */
export function describeFuzzyDate({ visitedOn, precision }: FuzzyDate): string {
  const [y, m, d] = visitedOn.split('-')
  if (precision === 'year') return y!
  const monthName = MONTH_NAMES[Number(m) - 1]
  const short = monthName ? monthName.slice(0, 3).replace(/^./, (c) => c.toUpperCase()) : m!
  if (precision === 'month') return `${short} ${y}`
  return `${Number(d)} ${short} ${y}`
}

/** The example sheet offered on the first screen of the wizard. */
export const CSV_TEMPLATE = `Place,Date,City,Country,Title,Notes,Rating,Tags
Jantar Mantar,13/01/2026,Jaipur,India,Sundials at dawn,Went at opening and had it to myself,5,"architecture, sunrise"
Marina Bay Sands,Mar 2019,Singapore,Singapore,,Rooftop after the conference,4,work
Kolkata,1998,,India,First flight,Only remember the year,,childhood
Eiffel Tower,2024-07-14,Paris,France,Bastille Day,,5,"landmark, holiday"
`

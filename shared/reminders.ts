/**
 * What a reminder says, decided without any I/O.
 *
 * The scheduled sender (netlify/functions/push-daily.ts) loads the diary and
 * the device's settings, then asks this module what — if anything — to send.
 * Keeping the decision pure is what lets the tests pin down the awkward cases:
 * time zones either side of midnight, 29 February, fuzzy dates, and the
 * lock-screen-safe wording.
 */
import type { DatePrecision, PushKind, PushMessage } from './types.ts'

export interface ReminderVisit {
  id: string
  placeId: string
  placeName: string
  countryCode: string | null
  visitedOn: string
  precision: DatePrecision
  title: string | null
}

export interface ReminderWish {
  id: string
  placeName: string
  countryCode: string | null
}

export interface LocalMoment {
  /** YYYY-MM-DD on the device's own calendar. */
  date: string
  year: number
  month: number
  day: number
  hour: number
  /** 0 = Sunday. */
  weekday: number
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function isValidTimeZone(timeZone: string): boolean {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

/** The wall-clock date and hour at `now` in `timeZone`. Falls back to UTC. */
export function localMoment(now: Date, timeZone: string): LocalMoment {
  const zone = isValidTimeZone(timeZone) ? timeZone : 'UTC'
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const year = Number(get('year'))
  const month = Number(get('month'))
  const day = Number(get('day'))
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    year,
    month,
    day,
    hour: Number(get('hour')) % 24,
    weekday: Math.max(0, WEEKDAYS.indexOf(get('weekday'))),
  }
}

function flag(code: string | null): string {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return ''
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)))
}

function yearsAgo(n: number): string {
  return n === 1 ? 'A year ago' : `${n} years ago`
}

/**
 * Dated visits whose anniversary is today, most recent year first, one per place.
 *
 * Only `day` precision counts: a visit known only to the month has no day to
 * be the anniversary of. A 29 February visit is remembered on 28 February in a
 * year that has no 29th, rather than skipped for three years in four.
 */
export function onThisDay(visits: ReminderVisit[], today: LocalMoment): ReminderVisit[] {
  const mmdd = today.date.slice(5)
  const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  const alsoLeapDay = mmdd === '02-28' && !isLeap(today.year)

  const hits = visits.filter((v) => {
    if (v.precision !== 'day') return false
    const year = Number(v.visitedOn.slice(0, 4))
    if (!(year < today.year)) return false
    const md = v.visitedOn.slice(5, 10)
    return md === mmdd || (alsoLeapDay && md === '02-29')
  })
  return dedupeByPlace(hits.sort((a, b) => b.visitedOn.localeCompare(a.visitedOn)))
}

/** Visits in this calendar month in earlier years (day or month precision). */
export function thisMonthInPastYears(visits: ReminderVisit[], today: LocalMoment): ReminderVisit[] {
  const mm = String(today.month).padStart(2, '0')
  const hits = visits.filter(
    (v) =>
      v.precision !== 'year' &&
      v.visitedOn.slice(5, 7) === mm &&
      Number(v.visitedOn.slice(0, 4)) < today.year,
  )
  return dedupeByPlace(hits.sort((a, b) => b.visitedOn.localeCompare(a.visitedOn)))
}

function dedupeByPlace(list: ReminderVisit[]): ReminderVisit[] {
  const seen = new Set<string>()
  return list.filter((v) => (seen.has(v.placeId) ? false : (seen.add(v.placeId), true)))
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

export interface BuildOptions {
  kinds: PushKind[]
  discreet: boolean
}

/**
 * Every notification due for one device at its local `today`.
 *
 *  - onThisDay  every day there is an anniversary
 *  - monthly    on the 1st, when there is history for the month
 *  - wishlist   on the first Sunday of the month, rotating through the list
 *
 * `discreet` keeps place names off the lock screen: the body says only that
 * there is a memory, and the place appears once the app is open.
 */
export function buildReminders(
  visits: ReminderVisit[],
  wishes: ReminderWish[],
  today: LocalMoment,
  { kinds, discreet }: BuildOptions,
): PushMessage[] {
  const out: PushMessage[] = []

  if (kinds.includes('onThisDay')) {
    const hits = onThisDay(visits, today)
    if (hits.length) {
      const first = hits[0]!
      const ago = today.year - Number(first.visitedOn.slice(0, 4))
      const name = `${first.placeName}${flag(first.countryCode) ? ` ${flag(first.countryCode)}` : ''}`
      const body = discreet
        ? hits.length === 1
          ? 'You have a memory from this day. Tap to see it.'
          : `You have ${hits.length} memories from this day. Tap to see them.`
        : hits.length === 1
          ? `${yearsAgo(ago)} — ${name}${first.title ? `: ${first.title}` : ''}`
          : `${yearsAgo(ago)} — ${name}, and ${hits.length - 1} more ${hits.length === 2 ? 'memory' : 'memories'}`
      out.push({
        title: 'On this day',
        body,
        url: hits.length === 1 ? `/?place=${encodeURIComponent(first.placeId)}` : '/journal',
        tag: `mwd-on-this-day-${today.date}`,
        badge: hits.length,
      })
    }
  }

  if (kinds.includes('monthly') && today.day === 1) {
    const hits = thisMonthInPastYears(visits, today)
    if (hits.length) {
      const month = MONTHS[today.month - 1]!
      const shown = hits.slice(0, 2).map((v) => `${v.placeName} (${v.visitedOn.slice(0, 4)})`)
      const more = hits.length - shown.length
      out.push({
        title: `${month}, in years gone by`,
        body: discreet
          ? `Your memories from ${month} are waiting.`
          : `${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
        url: '/journal',
        tag: `mwd-monthly-${today.date.slice(0, 7)}`,
      })
    }
  }

  if (kinds.includes('wishlist') && wishes.length && today.weekday === 0 && today.day <= 7) {
    // Rotates by month, so it is a different place each time but the same one
    // if the function happens to run twice.
    const wish = wishes[(today.year * 12 + today.month) % wishes.length]!
    out.push({
      title: 'Still on your wishlist',
      body: discreet
        ? 'A place on your wishlist is waiting.'
        : `${wish.placeName}${flag(wish.countryCode) ? ` ${flag(wish.countryCode)}` : ''} — maybe this is the year?`,
      url: `/?wish=${encodeURIComponent(wish.id)}`,
      tag: `mwd-wishlist-${today.date.slice(0, 7)}`,
    })
  }

  return out
}

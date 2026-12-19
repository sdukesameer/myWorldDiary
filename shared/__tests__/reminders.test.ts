import { describe, expect, it } from 'vitest'
import {
  buildReminders,
  isValidTimeZone,
  localMoment,
  onThisDay,
  thisMonthInPastYears,
} from '../reminders.ts'
import type { LocalMoment, ReminderVisit } from '../reminders.ts'

function visit(id: string, visitedOn: string, extra: Partial<ReminderVisit> = {}): ReminderVisit {
  return {
    id,
    placeId: `p-${id}`,
    placeName: `Place ${id}`,
    countryCode: 'IN',
    visitedOn,
    precision: 'day',
    title: null,
    ...extra,
  }
}

function on(date: string, extra: Partial<LocalMoment> = {}): LocalMoment {
  const [y, m, d] = date.split('-').map(Number)
  return { date, year: y!, month: m!, day: d!, hour: 9, weekday: new Date(date).getUTCDay(), ...extra }
}

describe('localMoment', () => {
  it('reads the wall clock in the device zone, either side of midnight UTC', () => {
    const t = new Date('2026-03-10T20:00:00Z')
    expect(localMoment(t, 'Asia/Kolkata')).toMatchObject({ date: '2026-03-11', hour: 1 })
    expect(localMoment(t, 'America/Los_Angeles')).toMatchObject({ date: '2026-03-10', hour: 13 })
    expect(localMoment(t, 'UTC')).toMatchObject({ date: '2026-03-10', hour: 20, weekday: 2 })
  })

  it('falls back to UTC for a zone that does not exist', () => {
    expect(localMoment(new Date('2026-01-01T05:00:00Z'), 'Mars/Olympus')).toMatchObject({ hour: 5 })
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
    expect(isValidTimeZone('Europe/London')).toBe(true)
  })
})

describe('onThisDay', () => {
  it('finds dated anniversaries from earlier years only, newest first', () => {
    const hits = onThisDay(
      [
        visit('a', '2019-07-04'),
        visit('b', '2023-07-04'),
        visit('c', '2026-07-04'), // today, not a memory yet
        visit('d', '2020-07-05'),
        visit('e', '2018-07-04', { precision: 'month' }), // no real day
      ],
      on('2026-07-04'),
    )
    expect(hits.map((h) => h.id)).toEqual(['b', 'a'])
  })

  it('remembers 29 February on the 28th in a common year', () => {
    expect(onThisDay([visit('leap', '2024-02-29')], on('2027-02-28')).map((h) => h.id)).toEqual(['leap'])
    expect(onThisDay([visit('leap', '2024-02-29')], on('2028-02-28'))).toEqual([])
  })

  it('names a place once even with several visits on the day', () => {
    const hits = onThisDay(
      [visit('a', '2019-07-04', { placeId: 'same' }), visit('b', '2021-07-04', { placeId: 'same' })],
      on('2026-07-04'),
    )
    expect(hits).toHaveLength(1)
  })
})

describe('thisMonthInPastYears', () => {
  it('includes month-precision visits but not year-only ones', () => {
    const hits = thisMonthInPastYears(
      [
        visit('a', '2019-12-01', { precision: 'month' }),
        visit('b', '2020-12-15'),
        visit('c', '2015-01-01', { precision: 'year' }),
        visit('d', '2026-12-01'),
      ],
      on('2026-12-01'),
    )
    expect(hits.map((h) => h.id)).toEqual(['b', 'a'])
  })
})

describe('buildReminders', () => {
  const visits = [visit('a', '2023-07-04', { placeName: 'Jaipur', title: 'Pink city' })]

  it('words a single anniversary with the place, years ago and title', () => {
    const [m] = buildReminders(visits, [], on('2026-07-04'), { kinds: ['onThisDay'], discreet: false })
    expect(m).toMatchObject({ title: 'On this day', url: '/?place=p-a', badge: 1 })
    expect(m!.body).toBe('3 years ago — Jaipur 🇮🇳: Pink city')
  })

  it('keeps the place off the lock screen when discreet', () => {
    const [m] = buildReminders(visits, [], on('2026-07-04'), { kinds: ['onThisDay'], discreet: true })
    expect(m!.body).not.toContain('Jaipur')
    expect(m!.body).not.toContain('Pink')
  })

  it('sends nothing for a kind that is switched off, or a day with nothing', () => {
    expect(buildReminders(visits, [], on('2026-07-04'), { kinds: [], discreet: false })).toEqual([])
    expect(buildReminders(visits, [], on('2026-07-05'), { kinds: ['onThisDay'], discreet: false })).toEqual([])
  })

  it('sends the monthly roundup only on the 1st', () => {
    const v = [visit('a', '2020-07-20', { placeName: 'Goa' })]
    expect(buildReminders(v, [], on('2026-07-02'), { kinds: ['monthly'], discreet: false })).toEqual([])
    const [m] = buildReminders(v, [], on('2026-07-01'), { kinds: ['monthly'], discreet: false })
    expect(m!.body).toBe('Goa (2020)')
  })

  it('nudges a wish only on the first Sunday of the month', () => {
    const wishes = [{ id: 'w1', placeName: 'Kyoto', countryCode: 'JP' }]
    // 2026-07-05 is a Sunday and within the first seven days.
    const [m] = buildReminders([], wishes, on('2026-07-05'), { kinds: ['wishlist'], discreet: false })
    expect(m).toMatchObject({ url: '/?wish=w1' })
    expect(buildReminders([], wishes, on('2026-07-12'), { kinds: ['wishlist'], discreet: false })).toEqual([])
  })

  it('only ever links to a same-origin path', () => {
    const evil = [visit('a', '2023-07-04', { placeId: '//evil.example/../x' })]
    const [m] = buildReminders(evil, [], on('2026-07-04'), { kinds: ['onThisDay'], discreet: false })
    expect(m!.url.startsWith('/?place=')).toBe(true)
    expect(m!.url).not.toContain('//')
  })
})

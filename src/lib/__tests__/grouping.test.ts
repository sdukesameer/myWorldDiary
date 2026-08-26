import { describe, expect, it } from 'vitest'
import type { AtlasVisit } from '@shared/types'
import {
  DEFAULT_GAP_DAYS,
  TRIP_COLOURS,
  colourForDay,
  colourForGroup,
  groupVisits,
} from '../grouping'

/** A minimal visit. Only the fields grouping actually reads are meaningful. */
function visit(id: string, visitedOn: string, tripId: string | null = null): AtlasVisit {
  return {
    id,
    placeId: `plc_${id}`,
    tripId,
    visitedOn,
    endedOn: null,
    precision: 'day',
    title: null,
    notes: null,
    rating: null,
    tags: [],
    source: 'manual',
  } as AtlasVisit
}

describe('groupVisits', () => {
  it('returns nothing for no visits', () => {
    expect(groupVisits([])).toEqual([])
  })

  it('puts one visit in one group', () => {
    const groups = groupVisits([visit('a', '2026-03-01')])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.visitIds).toEqual(['a'])
    expect(groups[0]!.firstOn).toBe('2026-03-01')
    expect(groups[0]!.lastOn).toBe('2026-03-01')
  })

  it('keeps visits inside the gap together', () => {
    const groups = groupVisits([
      visit('a', '2026-03-01'),
      visit('b', '2026-03-05'),
      visit('c', '2026-03-10'),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.visitIds).toEqual(['a', 'b', 'c'])
  })

  it('splits on a gap larger than the threshold', () => {
    const groups = groupVisits([visit('a', '2026-01-01'), visit('b', '2026-03-01')])
    expect(groups).toHaveLength(2)
  })

  it('treats exactly the threshold as the same journey', () => {
    // 20 days apart, gapDays = 20: `apart > gapDays` is false, so one trip.
    const groups = groupVisits([visit('a', '2026-03-01'), visit('b', '2026-03-21')])
    expect(groups).toHaveLength(1)
  })

  it('splits one day past the threshold', () => {
    const groups = groupVisits([visit('a', '2026-03-01'), visit('b', '2026-03-22')])
    expect(groups).toHaveLength(2)
  })

  it('honours a custom gap', () => {
    const pair = [visit('a', '2026-03-01'), visit('b', '2026-03-05')]
    expect(groupVisits(pair, 2)).toHaveLength(2)
    expect(groupVisits(pair, 10)).toHaveLength(1)
  })

  it('sorts unordered input before grouping', () => {
    const groups = groupVisits([
      visit('c', '2026-03-10'),
      visit('a', '2026-03-01'),
      visit('b', '2026-03-05'),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.visitIds).toEqual(['a', 'b', 'c'])
  })

  it('groups by trip regardless of how far apart the dates are', () => {
    const groups = groupVisits([
      visit('a', '2026-01-01', 'trp_1'),
      visit('b', '2026-09-01', 'trp_1'),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.tripId).toBe('trp_1')
    expect(groups[0]!.firstOn).toBe('2026-01-01')
    expect(groups[0]!.lastOn).toBe('2026-09-01')
  })

  it('keeps two trips separate even when their dates interleave', () => {
    const groups = groupVisits([
      visit('a', '2026-03-01', 'trp_1'),
      visit('b', '2026-03-02', 'trp_2'),
      visit('c', '2026-03-03', 'trp_1'),
    ])
    expect(groups).toHaveLength(2)
    expect(groups.map((g) => g.tripId).sort()).toEqual(['trp_1', 'trp_2'])
  })

  it('mixes trip groups and inferred groups, ordered by first date', () => {
    const groups = groupVisits([
      visit('loose', '2026-06-01'),
      visit('trip', '2026-01-01', 'trp_1'),
    ])
    expect(groups.map((g) => g.firstOn)).toEqual(['2026-01-01', '2026-06-01'])
  })

  it('gives every group a distinct key', () => {
    const groups = groupVisits([
      visit('a', '2026-01-01'),
      visit('b', '2026-06-01'),
      visit('c', '2026-03-01', 'trp_1'),
    ])
    expect(new Set(groups.map((g) => g.key)).size).toBe(groups.length)
  })

  it('accounts for every visit exactly once', () => {
    const input = [
      visit('a', '2026-01-01'),
      visit('b', '2026-01-02'),
      visit('c', '2026-06-01'),
      visit('d', '2026-06-02', 'trp_1'),
      visit('e', '2027-01-01', 'trp_1'),
    ]
    const ids = groupVisits(input).flatMap((g) => g.visitIds)
    expect(ids.sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('spans leap-day and year boundaries correctly', () => {
    // 2024-02-20 -> 2024-03-05 is 14 days across a leap February: one journey.
    expect(groupVisits([visit('a', '2024-02-20'), visit('b', '2024-03-05')])).toHaveLength(1)
    // 2025-12-28 -> 2026-01-05 is 8 days across new year: one journey.
    expect(groupVisits([visit('a', '2025-12-28'), visit('b', '2026-01-05')])).toHaveLength(1)
  })

  it('documents its default gap', () => {
    expect(DEFAULT_GAP_DAYS).toBe(20)
  })
})

describe('colourForGroup', () => {
  it('cycles the palette', () => {
    for (let i = 0; i < TRIP_COLOURS.length; i++) {
      expect(colourForGroup(i)).toBe(TRIP_COLOURS[i])
    }
    expect(colourForGroup(TRIP_COLOURS.length)).toBe(TRIP_COLOURS[0])
  })

  it('never returns undefined, for any index', () => {
    for (const i of [-7, -1, 0, 1, 3, 4, 99, 1000]) {
      expect(TRIP_COLOURS).toContain(colourForGroup(i))
    }
  })

  it('gives consecutive journeys different colours', () => {
    for (let i = 0; i < 12; i++) {
      expect(colourForGroup(i)).not.toBe(colourForGroup(i + 1))
    }
  })
})

describe('colourForDay', () => {
  it('never paints a day in its own journey colour', () => {
    // Day 0 of journey N must differ from journey N's colour, or a marker and
    // its trip would read as the same thing at the zoom where both show.
    for (let i = 0; i < TRIP_COLOURS.length; i++) {
      expect(colourForDay(i)).not.toBe(colourForGroup(i))
    }
  })

  it('gives consecutive days different colours', () => {
    for (let i = 0; i < 12; i++) {
      expect(colourForDay(i)).not.toBe(colourForDay(i + 1))
    }
  })
})

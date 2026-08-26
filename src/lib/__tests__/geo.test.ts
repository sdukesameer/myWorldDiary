import { describe, expect, it } from 'vitest'
import {
  bowedArc,
  centroid,
  flagEmoji,
  formatKm,
  greatCircle,
  haversineKm,
  splitAntimeridian,
} from '../geo'

describe('haversineKm', () => {
  it('is zero for a point against itself', () => {
    expect(haversineKm({ lng: 77.2, lat: 28.6 }, { lng: 77.2, lat: 28.6 })).toBe(0)
  })

  it('matches a known distance', () => {
    // Kolkata -> Delhi, ~1305 km by great circle.
    const km = haversineKm({ lng: 88.36, lat: 22.57 }, { lng: 77.21, lat: 28.61 })
    expect(km).toBeGreaterThan(1280)
    expect(km).toBeLessThan(1330)
  })

  it('is symmetric', () => {
    const a = { lng: 12, lat: -34 }
    const b = { lng: -101, lat: 56 }
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 9)
  })

  it('measures a quarter of the globe from equator to pole', () => {
    const km = haversineKm({ lng: 0, lat: 0 }, { lng: 0, lat: 90 })
    expect(km).toBeCloseTo((Math.PI / 2) * 6371, 0)
  })

  it('handles the short way round the antimeridian', () => {
    // 1 degree apart across the seam, not 359.
    const km = haversineKm({ lng: 179.5, lat: 0 }, { lng: -179.5, lat: 0 })
    expect(km).toBeLessThan(120)
  })

  it('does not drop sub-kilometre hops to zero', () => {
    // Chandni Chowk -> Red Fort, the pair that exposed the old `km < 1` filter.
    const km = haversineKm({ lng: 77.2303, lat: 28.6506 }, { lng: 77.2410, lat: 28.6562 })
    expect(km).toBeGreaterThan(0.5)
    expect(km).toBeLessThan(2)
  })
})

describe('greatCircle', () => {
  it('starts and ends on the given points', () => {
    const a = { lng: 10, lat: 20 }
    const b = { lng: 40, lat: 50 }
    const line = greatCircle(a, b, 16)
    expect(line[0]![0]).toBeCloseTo(10, 6)
    expect(line[0]![1]).toBeCloseTo(20, 6)
    expect(line[line.length - 1]![0]).toBeCloseTo(40, 6)
    expect(line[line.length - 1]![1]).toBeCloseTo(50, 6)
  })

  it('returns segments + 1 points', () => {
    expect(greatCircle({ lng: 0, lat: 0 }, { lng: 30, lat: 30 }, 8)).toHaveLength(9)
  })
})

describe('bowedArc', () => {
  it('keeps both endpoints exactly', () => {
    const arc = bowedArc({ lng: 88.36, lat: 22.57 }, { lng: 77.21, lat: 28.61 }, 24)
    expect(arc[0]![0]).toBeCloseTo(88.36, 4)
    expect(arc[arc.length - 1]![0]).toBeCloseTo(77.21, 4)
  })

  it('bows away from the direct great circle in the middle', () => {
    const a = { lng: 0, lat: 0 }
    const b = { lng: 60, lat: 0 }
    const straight = greatCircle(a, b, 24)
    const bowed = bowedArc(a, b, 24)
    const mid = Math.floor(bowed.length / 2)
    // The whole point of the feature: the midpoint must not sit on the direct line.
    expect(Math.abs(bowed[mid]![1] - straight[mid]![1])).toBeGreaterThan(0.5)
  })

  it('produces only finite coordinates', () => {
    for (const arc of [
      bowedArc({ lng: 0, lat: 90 }, { lng: 0, lat: -90 }, 12),
      bowedArc({ lng: 10, lat: 10 }, { lng: 10, lat: 10 }, 12),
      bowedArc({ lng: 179, lat: 1 }, { lng: -179, lat: -1 }, 12),
    ]) {
      for (const [lng, lat] of arc) {
        expect(Number.isFinite(lng)).toBe(true)
        expect(Number.isFinite(lat)).toBe(true)
      }
    }
  })
})

describe('splitAntimeridian', () => {
  it('leaves an ordinary line alone', () => {
    const line: [number, number][] = [
      [10, 0],
      [20, 0],
      [30, 0],
    ]
    expect(splitAntimeridian(line)).toEqual([line])
  })

  it('splits a line that jumps the seam', () => {
    const parts = splitAntimeridian([
      [170, 0],
      [179, 0],
      [-179, 0],
      [-170, 0],
    ])
    expect(parts).toHaveLength(2)
    expect(parts[0]).toEqual([
      [170, 0],
      [179, 0],
    ])
    expect(parts[1]).toEqual([
      [-179, 0],
      [-170, 0],
    ])
  })

  it('drops orphaned single points rather than emitting a zero-length line', () => {
    const parts = splitAntimeridian([
      [179, 0],
      [-179, 0],
    ])
    expect(parts).toEqual([])
  })
})

describe('centroid', () => {
  it('returns the origin for no points', () => {
    expect(centroid([])).toEqual({ lng: 0, lat: 0 })
  })

  it('returns the point itself for one', () => {
    expect(centroid([{ lng: 5, lat: -7 }])).toEqual({ lng: 5, lat: -7 })
  })

  it('averages two nearby points', () => {
    const c = centroid([
      { lng: 10, lat: 0 },
      { lng: 20, lat: 0 },
    ])
    expect(c.lng).toBeCloseTo(15, 6)
    expect(c.lat).toBeCloseTo(0, 6)
  })

  it('does not fly to the far side of the world across the antimeridian', () => {
    // Averaging degrees would give lng 0 — the Gulf of Guinea, not Fiji.
    const c = centroid([
      { lng: 179, lat: -17 },
      { lng: -179, lat: -18 },
    ])
    expect(Math.abs(c.lng)).toBeGreaterThan(170)
  })
})

describe('flagEmoji', () => {
  it('maps a country code to its flag', () => {
    expect(flagEmoji('IN')).toBe('🇮🇳')
    expect(flagEmoji('ae')).toBe('🇦🇪')
  })

  it('falls back to a white flag for anything unusable', () => {
    for (const bad of [null, undefined, '', 'X', 'XYZ', '12']) {
      expect(flagEmoji(bad)).toBe('🏳️')
    }
  })
})

describe('formatKm', () => {
  it('never claims a precision it does not have', () => {
    expect(formatKm(0)).toBe('<1 km')
    expect(formatKm(0.4)).toBe('<1 km')
  })

  it('rounds and groups', () => {
    expect(formatKm(1)).toBe('1 km')
    expect(formatKm(899.6)).toBe('900 km')
    expect(formatKm(31932.4)).toBe('31,932 km')
  })
})

import { describe, expect, it } from 'vitest'
import { landing } from './sheet'

describe('landing', () => {
  it('moves one stop on a flick, and closes below the lowest', () => {
    expect(landing('half', 0.4, -1)).toBe('full')
    expect(landing('full', 0.1, 1)).toBe('half')
    expect(landing('peek', 0.72, 1)).toBeNull()
  })
  it('goes to the nearest stop when let go slowly', () => {
    expect(landing('half', 0.1, 0)).toBe('full')
    expect(landing('full', 0.6, 0)).toBe('peek')
    expect(landing('peek', 0.9, 0)).toBeNull()
  })
})

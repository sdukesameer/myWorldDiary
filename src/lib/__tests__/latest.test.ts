import { expect, it } from 'vitest'
import { latest } from '../latest.ts'

it('drops a reply once it is cancelled or another call starts', () => {
  const lookups = latest()
  const first = lookups.start()
  expect(first()).toBe(true)
  lookups.cancel()
  expect(first()).toBe(false)
  const second = lookups.start()
  const third = lookups.start()
  expect([first(), second(), third()]).toEqual([false, false, true])
})

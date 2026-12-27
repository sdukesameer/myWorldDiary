/**
 * Tells a slow reply whether it is still wanted.
 *
 * `start` returns a check that turns false once another call starts or `cancel` runs.
 */
export function latest() {
  let current = 0
  return {
    start() {
      const mine = ++current
      return () => mine === current
    },
    cancel() {
      current++
    },
  }
}

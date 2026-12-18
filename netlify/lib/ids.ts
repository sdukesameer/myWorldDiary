/** Short, sortable, URL-safe ids. Sortable so `?place=<id>` links stay tidy. */
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

export function newId(prefix: string): string {
  const time = Date.now().toString(36).padStart(9, '0')
  // Rejection sampling: 256 isn't a multiple of 36, so a plain `b % 36` would make
  // the first four characters of the alphabet slightly more likely than the rest.
  const limit = 256 - (256 % ALPHABET.length)
  let random = ''
  while (random.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < limit && random.length < 8) random += ALPHABET[b % ALPHABET.length]
    }
  }
  return `${prefix}_${time}${random}`
}

/**
 * Rounds coordinates to ~11m before they are used for dedupe keys.
 *
 * Two geocoder lookups of the same landmark rarely return byte-identical
 * floats, so without this the unique index in db/schema.ts would happily store
 * "Jantar Mantar" twice.
 */
export function roundCoord(n: number): number {
  return Math.round(n * 1e4) / 1e4
}

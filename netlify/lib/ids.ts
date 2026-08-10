/** Short, sortable, URL-safe ids. Sortable so `?place=<id>` links stay tidy. */
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

export function newId(prefix: string): string {
  const time = Date.now().toString(36).padStart(9, '0')
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  let random = ''
  for (const b of bytes) random += ALPHABET[b % ALPHABET.length]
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

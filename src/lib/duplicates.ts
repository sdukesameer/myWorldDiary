import type { AtlasIndex } from './atlas'
import { haversineKm } from './geo'
import type { AtlasPlace } from '@shared/types'

/**
 * Finding the same place recorded twice.
 *
 * A diary assembled from a geocoder, a CSV importer and Google Takeout will hold
 * the same doorway under two names — "Howrah Junction" and "Howrah Railway
 * Station", 60m apart — and nothing in the app notices. Two rows means two dots,
 * two photo lookups, and a visit count that under-reports where you actually keep
 * going back.
 *
 * Detection is deliberately conservative. A false positive here merges two real,
 * distinct places and loses the distinction permanently, so both tests must pass:
 * near in space *and* alike in name. Neither alone is enough — two adjacent shops
 * are 20m apart and unrelated, and there are a hundred places called "Central
 * Station" across the world.
 */

/** Metres, not kilometres: the scale this is actually reasoning at. */
export const DEFAULT_MAX_METRES = 250

/** Token overlap at or above this counts as the same name. */
export const DEFAULT_MIN_SIMILARITY = 0.5

export interface DuplicatePair {
  /** The row to keep — the one carrying more history. */
  keep: AtlasPlace
  /** The row to fold into it. */
  drop: AtlasPlace
  metres: number
  similarity: number
  keepVisits: number
  dropVisits: number
  /** Why these two were paired, in words, for the review list. */
  reason: string
}

/**
 * Strips a name down to comparable tokens.
 *
 * Diacritics folded, punctuation dropped, and the words that carry no identifying
 * information removed — "the", "railway", "station", "junction", "airport" and
 * friends are what these near-duplicates differ *by*, so leaving them in is what
 * makes the two names look unalike.
 */
const NOISE = new Set([
  'the', 'a', 'of', 'and', 'at', 'in', 'on',
  'railway', 'rail', 'station', 'junction', 'jn', 'terminus', 'terminal',
  'airport', 'international', 'intl', 'domestic',
  'municipal', 'corporation', 'city', 'town', 'district',
  'road', 'rd', 'street', 'st', 'marg',
])

export function nameTokens(name: string): string[] {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !NOISE.has(t))
}

/**
 * How alike two names are, 0 to 1.
 *
 * Jaccard over the meaningful tokens, with one carefully bounded exception for
 * containment. "Howrah Junction" and "Howrah Railway Station" both reduce to
 * `["howrah"]`, which is an equal set and scores 1 — that is the case worth
 * catching, and it is the reason the noise list exists.
 *
 * The exception deliberately does *not* fire when one side reduces to a single
 * token that merely appears somewhere inside a much longer name. Real data made
 * that concrete: "Ajmer Junction" reduces to `["ajmer"]`, which is contained in
 * "Dargah-e-Khawaja Garib Nawaz … Ajmer Sharif", so a plain containment rule
 * scored a railway station and a shrine 900m apart as the same place. A city name
 * inside a longer place name is the commonest shape of that mistake, so a
 * one-token overlap has to earn its score through Jaccard like anything else.
 */
export function nameSimilarity(a: string, b: string): number {
  const ta = new Set(nameTokens(a))
  const tb = new Set(nameTokens(b))
  if (!ta.size || !tb.size) return 0

  const [small, large] = ta.size <= tb.size ? [ta, tb] : [tb, ta]
  let shared = 0
  for (const t of small) if (large.has(t)) shared += 1

  const containment = shared === small.size
  // Equal sets are the same name however long: always a full match.
  if (containment && ta.size === tb.size) return 1
  // Containment of two or more tokens is specific enough to trust.
  if (containment && small.size >= 2) return 1

  return shared / (ta.size + tb.size - shared)
}

/**
 * Which of two rows should survive a merge.
 *
 * More visits first — that row is what most of the diary already points at. Then
 * a photo, because losing one means a fresh lookup. Then the shorter name, on the
 * grounds that the geocoder's verbose form ("Jaipur Municipal Corporation") is
 * almost never the one you would have typed.
 */
function preferred(a: AtlasPlace, aVisits: number, b: AtlasPlace, bVisits: number): boolean {
  if (aVisits !== bVisits) return aVisits > bVisits
  if (Boolean(a.photoUrl) !== Boolean(b.photoUrl)) return Boolean(a.photoUrl)
  if (a.name.length !== b.name.length) return a.name.length < b.name.length
  return a.id < b.id
}

export function findDuplicates(
  index: AtlasIndex,
  {
    maxMetres = DEFAULT_MAX_METRES,
    minSimilarity = DEFAULT_MIN_SIMILARITY,
  }: { maxMetres?: number; minSimilarity?: number } = {},
): DuplicatePair[] {
  const places = index.payload.places
  const pairs: DuplicatePair[] = []
  // Each place may only be dropped once, or a chain of three near-identical rows
  // would produce merges that contradict each other.
  const claimed = new Set<string>()

  for (let i = 0; i < places.length; i++) {
    for (let j = i + 1; j < places.length; j++) {
      const a = places[i]!
      const b = places[j]!
      if (claimed.has(a.id) || claimed.has(b.id)) continue

      const metres =
        haversineKm({ lng: a.lng, lat: a.lat }, { lng: b.lng, lat: b.lat }) * 1000
      if (metres > maxMetres) continue

      const similarity = nameSimilarity(a.name, b.name)
      if (similarity < minSimilarity) continue

      const aVisits = index.visitsByPlace.get(a.id)?.length ?? 0
      const bVisits = index.visitsByPlace.get(b.id)?.length ?? 0
      const aWins = preferred(a, aVisits, b, bVisits)
      const keep = aWins ? a : b
      const drop = aWins ? b : a

      claimed.add(drop.id)
      pairs.push({
        keep,
        drop,
        metres: Math.round(metres),
        similarity,
        keepVisits: aWins ? aVisits : bVisits,
        dropVisits: aWins ? bVisits : aVisits,
        reason:
          similarity === 1
            ? `${Math.round(metres)}m apart, one name contains the other`
            : `${Math.round(metres)}m apart, names ${Math.round(similarity * 100)}% alike`,
      })
    }
  }

  // Closest and most alike first: those are the ones you can approve at a glance.
  return pairs.sort((x, y) => y.similarity - x.similarity || x.metres - y.metres)
}

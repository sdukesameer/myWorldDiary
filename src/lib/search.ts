import type { AtlasPlace } from '@shared/types'
import type { AtlasIndex } from '@/lib/atlas'

export interface DiaryMatch {
  place: AtlasPlace
  /** Why it matched, shown under the name so the result explains itself. */
  reason: string
  visitCount: number
  score: number
}

/**
 * Searching the diary you already have.
 *
 * Deliberately not fuzzy. A traveller's place names are proper nouns in a dozen
 * scripts, and edit-distance matching on those produces confident nonsense —
 * "Goa" scoring against "Genoa". Substring matching with a ranked set of fields
 * is predictable, which matters more here than clever: you are looking for
 * something you know is there.
 *
 * Fields are searched in descending order of how likely they are to be what you
 * typed, and the reason for the match is carried out with it. Matching a tag and
 * showing only the place name would leave you wondering why a result appeared.
 */
export function searchDiary(index: AtlasIndex, raw: string, limit = 8): DiaryMatch[] {
  const query = raw.trim().toLowerCase()
  if (query.length < 1) return []

  const matches: DiaryMatch[] = []

  for (const place of index.payload.places) {
    const visits = index.visitsByPlace.get(place.id) ?? []
    if (!visits.length) continue

    // A prefix match ranks above a match in the middle of a word, which is what
    // makes typing "ja" put Jaipur above Rajasthan.
    const rank = (value: string | null | undefined): number => {
      if (!value) return 0
      const lower = value.toLowerCase()
      if (lower.startsWith(query)) return 3
      return lower.includes(query) ? 2 : 0
    }

    let score = 0
    let reason = ''

    const nameRank = rank(place.name)
    if (nameRank) {
      score = nameRank * 100
      reason = [place.cityName, place.countryName].filter(Boolean).join(', ')
    }

    if (!score) {
      const cityRank = rank(place.cityName)
      if (cityRank) {
        score = cityRank * 60
        reason = `in ${place.cityName}`
      }
    }

    if (!score) {
      const countryRank = rank(place.countryName)
      if (countryRank) {
        score = countryRank * 40
        reason = `in ${place.countryName}`
      }
    }

    if (!score) {
      // Titles and tags come last: they are the least likely thing you typed,
      // but finding "the one with the sunrise photo" is exactly what they are for.
      for (const visit of visits) {
        if (visit.title && rank(visit.title)) {
          score = 30
          reason = `“${visit.title}”`
          break
        }
        const tag = visit.tags.find((t) => t.includes(query))
        if (tag) {
          score = 20
          reason = `tagged #${tag}`
          break
        }
        if (visit.notes && visit.notes.toLowerCase().includes(query)) {
          score = 10
          reason = 'in your notes'
          break
        }
      }
    }

    if (!score) continue

    // Somewhere you have been repeatedly is more likely to be what you meant,
    // but only as a tiebreak — never enough to outrank a better field match.
    matches.push({ place, reason, visitCount: visits.length, score: score + visits.length })
  }

  return matches.sort((a, b) => b.score - a.score || a.place.name.localeCompare(b.place.name)).slice(0, limit)
}

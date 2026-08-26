/**
 * Tag suggestions for the add-place form.
 *
 * Two sources, in this order:
 *
 *  1. tags you have already used, most-used first — reusing one is what makes
 *     tags searchable later, and a free-text box alone reliably produces "food",
 *     "Food" and "foodie" for the same idea;
 *  2. a starter set, so the very first entry in a fresh diary has something to
 *     tap instead of a blank box.
 *
 * The starter list is deliberately about *kinds of travel* rather than places or
 * feelings. "beach" and "museum" describe something you can later filter on;
 * "amazing" describes a mood that will not group anything.
 */

/**
 * Turns a typed string into a tag list.
 *
 * The one definition of what a comma-separated tag box means, shared by the add
 * form, the importer and the entries page — three places that previously each had
 * their own copy of this expression and could have drifted apart.
 *
 * Lower-cased so "Food" and "food" are the same tag, and de-duplicated so typing
 * one twice does not store it twice.
 */
export function parseTags(input: string): string[] {
  const seen = new Set<string>()
  for (const raw of input.split(/[,;|]/)) {
    const tag = raw.trim().toLowerCase()
    if (tag) seen.add(tag)
  }
  return [...seen]
}

export const RECOMMENDED_TAGS = [
  // Why you went
  'holiday',
  'work',
  'family',
  'roadtrip',
  'weekend',
  // What kind of place
  'beach',
  'mountains',
  'city',
  'village',
  'island',
  'desert',
  'lake',
  // What you did there
  'food',
  'hike',
  'museum',
  'temple',
  'nightlife',
  'shopping',
  'wildlife',
  'diving',
  // What it meant
  'first-time',
  'bucket-list',
  'birthplace',
  'honeymoon',
  'reunion',
  // Landmarks
  'unesco',
  'landmark',
  'architecture',
  'history',
  'sunrise',
  'sunset',
] as const

/**
 * Merges your own tags with the starter set, dropping anything already on the
 * entry being edited.
 *
 * `used` arrives most-used-first, and that order is preserved: a tag you reach
 * for constantly should be the first chip under your thumb, ahead of any
 * suggestion we invented.
 */
export function suggestTags(used: string[], alreadyOnEntry: string[], limit = 14): string[] {
  const excluded = new Set(alreadyOnEntry.map((t) => t.toLowerCase()))
  const out: string[] = []

  for (const tag of used) {
    if (out.length >= limit) return out
    if (!excluded.has(tag)) {
      out.push(tag)
      excluded.add(tag)
    }
  }

  for (const tag of RECOMMENDED_TAGS) {
    if (out.length >= limit) break
    if (!excluded.has(tag)) {
      out.push(tag)
      excluded.add(tag)
    }
  }

  return out
}

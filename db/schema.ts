import { sql, relations } from 'drizzle-orm'
import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

const now = sql`(unixepoch())`

/** A named journey that groups visits together, e.g. "Rajasthan, Jan 2026". */
export const trips = sqliteTable('trips', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  startDate: text('start_date'), // ISO yyyy-mm-dd
  endDate: text('end_date'),
  notes: text('notes'),
  /** Hex colour used for this trip's arc on the globe. */
  color: text('color'),
  createdAt: integer('created_at').notNull().default(now),
  updatedAt: integer('updated_at').notNull().default(now),
})

/**
 * A geographic location, deduplicated across visits. `kind` + `parentId` form
 * the country -> city -> spot hierarchy that drives the globe's zoom tiers, so
 * a "spot" like Jantar Mantar points at the "city" New Delhi, which points at
 * the "country" India.
 */
export const places = sqliteTable(
  'places',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['country', 'city', 'spot'] })
      .notNull()
      .default('spot'),
    parentId: text('parent_id'),

    lat: real('lat').notNull(),
    lng: real('lng').notNull(),

    countryCode: text('country_code'), // ISO 3166-1 alpha-2, uppercase
    countryName: text('country_name'),
    cityName: text('city_name'),

    /** Provenance from the geocoder, so a place can be re-resolved later. */
    osmId: text('osm_id'),
    wikidataId: text('wikidata_id'),

    /**
     * Resolved once then cached forever — see the photo cascade in
     * netlify/functions/_shared/photos.ts. We store the URL, never the bytes.
     */
    photoUrl: text('photo_url'),
    photoAttribution: text('photo_attribution'),
    // 'upload' is a photo of yours held in Netlify Blobs. 'none' means you removed
    // the photo, so none is looked up again; null means not looked up yet. The enum is a
    // TypeScript-level constraint only — SQLite stores this as plain text with no
    // CHECK — so adding a value needs no migration.
    photoSource: text('photo_source', {
      enum: ['manual', 'local', 'wikimedia', 'staticmap', 'upload', 'none'],
    }),
    photoFetchedAt: integer('photo_fetched_at'),

    createdAt: integer('created_at').notNull().default(now),
    updatedAt: integer('updated_at').notNull().default(now),
  },
  (t) => [
    index('places_parent_idx').on(t.parentId),
    index('places_kind_idx').on(t.kind),
    index('places_country_idx').on(t.countryCode),
    // Guards against the importer creating a second "New Delhi" when it
    // reverse-geocodes a coordinate that rounds to the same spot.
    uniqueIndex('places_dedupe_idx').on(t.kind, t.name, t.lat, t.lng),
  ],
)

/** "I was at <place> on <date>." The diary entry itself. */
export const visits = sqliteTable(
  'visits',
  {
    id: text('id').primaryKey(),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    tripId: text('trip_id').references(() => trips.id, { onDelete: 'set null' }),

    visitedOn: text('visited_on').notNull(), // ISO yyyy-mm-dd
    endedOn: text('ended_on'), // set for multi-day stays

    /**
     * How much of `visitedOn` is real. Childhood entries are often only
     * 'year' ("Kolkata, sometime in 1998") — without this you would be forced
     * to invent a fake day for half your life.
     */
    precision: text('precision', { enum: ['day', 'month', 'year'] })
      .notNull()
      .default('day'),

    title: text('title'),
    notes: text('notes'),
    rating: integer('rating'), // 1-5
    tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default([]),

    /**
     * 'takeout' and 'csv' rows can each be rolled back wholesale after a bad
     * import. SQLite stores this as plain text with no CHECK constraint, so
     * widening the list is a type-level change only — no migration needed.
     */
    source: text('source', { enum: ['manual', 'takeout', 'seed', 'csv'] })
      .notNull()
      .default('manual'),

    createdAt: integer('created_at').notNull().default(now),
    updatedAt: integer('updated_at').notNull().default(now),
  },
  (t) => [
    index('visits_place_idx').on(t.placeId),
    index('visits_trip_idx').on(t.tripId),
    // The timeline scrubber and the chronological arc ordering both read in
    // date order, so this index carries the two hottest queries.
    index('visits_date_idx').on(t.visitedOn),
    index('visits_source_idx').on(t.source),
  ],
)

/** Places you want to go — rendered in a different colour on the globe. */
export const wishlist = sqliteTable(
  'wishlist',
  {
    id: text('id').primaryKey(),
    placeId: text('place_id')
      .notNull()
      .references(() => places.id, { onDelete: 'cascade' }),
    note: text('note'),
    createdAt: integer('created_at').notNull().default(now),
  },
  (t) => [uniqueIndex('wishlist_place_idx').on(t.placeId)],
)

/**
 * Places that are yours rather than visited: home, the office, a parent's house.
 *
 * A separate table from `places` on purpose. A place is somewhere you went on a
 * date; these have no dates, are never part of a journey, and must never appear in
 * the visit count or the arcs. They exist to be a fixed point — the origin every
 * distance is measured from — and to be labelled with your own name for somewhere
 * rather than the geocoder's.
 *
 * Exactly one row may be `is_home`, enforced in the endpoint rather than by a
 * constraint: SQLite cannot express "at most one true" without a partial unique
 * index, and the write path is the only way in.
 */
export const pins = sqliteTable(
  'pins',
  {
    id: text('id').primaryKey(),
    /** Your name for it — "Home", "Office", "Ma's place". */
    label: text('label').notNull(),
    /** One of a small set of drawable marks; see src/lib/pins.ts. */
    icon: text('icon', {
      enum: ['home', 'work', 'star', 'heart', 'pin'],
    })
      .notNull()
      .default('pin'),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    cityName: text('city_name'),
    countryCode: text('country_code'),
    countryName: text('country_name'),
    /** The origin for "how far from home" and for per-trip distances. */
    isHome: integer('is_home', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull().default(now),
    updatedAt: integer('updated_at').notNull().default(now),
  },
  (t) => [index('pins_home_idx').on(t.isHome)],
)

/**
 * Persistent rate-limit counters.
 *
 * Serverless functions get a fresh process per cold start, so an in-memory
 * counter would reset constantly and make login throttling trivial to defeat.
 * Keeping the counters in Turso means the passcode is genuinely protected
 * against brute force regardless of how the platform recycles instances.
 */
export const rateLimits = sqliteTable(
  'rate_limits',
  {
    /** `${bucket}:${key}`, e.g. "login:203.0.113.7". */
    id: text('id').primaryKey(),
    count: integer('count').notNull().default(0),
    /** Unix seconds; the window is cleared once this passes. */
    resetAt: integer('reset_at').notNull(),
    /** Unix seconds; while in the future, all requests are rejected. */
    blockedUntil: integer('blocked_until'),
  },
  (t) => [index('rate_limits_reset_idx').on(t.resetAt)],
)

/**
 * Devices that asked for notifications (Web Push).
 *
 * One row per browser install, keyed by the push service's endpoint URL. The
 * keys are the browser's half of the encryption: payloads are encrypted to them
 * so the push service (Google, Apple, Mozilla, Microsoft) can never read a
 * memory in transit.
 *
 * Preferences live here rather than in the browser because the scheduled
 * sender runs on the server, with no page open, and has to know when it is
 * morning for *this* phone.
 */
export const pushSubscriptions = sqliteTable('push_subscriptions', {
  endpoint: text('endpoint').primaryKey(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  /** IANA zone, e.g. "Asia/Kolkata" — what "9 o'clock" means for this device. */
  timezone: text('timezone').notNull().default('UTC'),
  /** Local hour (0–23) the daily reminder is sent at. */
  notifyHour: integer('notify_hour').notNull().default(9),
  /** Which reminders this device wants; see PushKind in shared/types.ts. */
  kinds: text('kinds', { mode: 'json' }).$type<string[]>().notNull().default(['onThisDay']),
  /** Show only "a memory from today" on the lock screen, not where it was. */
  discreet: integer('discreet', { mode: 'boolean' }).notNull().default(true),
  /** The device-local date the daily run last handled — never two in one day. */
  lastSentOn: text('last_sent_on'),
  label: text('label'),
  createdAt: integer('created_at').notNull().default(now),
  updatedAt: integer('updated_at').notNull().default(now),
})

export const placesRelations = relations(places, ({ one, many }) => ({
  parent: one(places, {
    fields: [places.parentId],
    references: [places.id],
    relationName: 'placeHierarchy',
  }),
  children: many(places, { relationName: 'placeHierarchy' }),
  visits: many(visits),
}))

export const visitsRelations = relations(visits, ({ one }) => ({
  place: one(places, { fields: [visits.placeId], references: [places.id] }),
  trip: one(trips, { fields: [visits.tripId], references: [trips.id] }),
}))

export const tripsRelations = relations(trips, ({ many }) => ({
  visits: many(visits),
}))

export type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect
export type Pin = typeof pins.$inferSelect
export type NewPin = typeof pins.$inferInsert
export type Trip = typeof trips.$inferSelect
export type Place = typeof places.$inferSelect
export type Visit = typeof visits.$inferSelect
export type WishlistItem = typeof wishlist.$inferSelect

export type NewTrip = typeof trips.$inferInsert
export type NewPlace = typeof places.$inferInsert
export type NewVisit = typeof visits.$inferInsert

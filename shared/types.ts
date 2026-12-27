/**
 * The API contract between the browser and the Netlify Functions.
 *
 * Imported by both `src/` and `netlify/functions/`, so it must stay free of
 * any runtime dependency — types only, no imports from drizzle or react.
 */

export type PlaceKind = 'country' | 'city' | 'spot'
export type DatePrecision = 'day' | 'month' | 'year'
/**
 * Where a visit came from. `csv` and `takeout` exist as their own values so a
 * regretted bulk import can be rolled back wholesale without touching the
 * entries you typed by hand.
 */
export type VisitSource = 'manual' | 'takeout' | 'seed' | 'csv'
/**
 * Where a place's photo came from.
 *
 * `upload` is yours, held in Netlify Blobs and served back through
 * /api/photo/file. Every other source is a URL we merely point at.
 */
export type PhotoSource = 'manual' | 'local' | 'wikimedia' | 'staticmap' | 'upload' | 'none'

/**
 * The largest photo that can be uploaded: 4.5 MB.
 *
 * Netlify's ceiling, not a choice. A function request or response may carry 6 MB,
 * and binary is base64-encoded on the way through, which leaves about this much.
 * Anything larger is refused by the platform before our code runs.
 */
export const MAX_PHOTO_BYTES = 4.5 * 1024 * 1024

export interface AtlasPlace {
  id: string
  name: string
  kind: PlaceKind
  parentId: string | null
  lat: number
  lng: number
  countryCode: string | null
  countryName: string | null
  cityName: string | null
  photoUrl: string | null
  photoAttribution: string | null
  photoSource: PhotoSource | null
}

export interface AtlasVisit {
  id: string
  placeId: string
  tripId: string | null
  visitedOn: string
  endedOn: string | null
  precision: DatePrecision
  title: string | null
  notes: string | null
  rating: number | null
  tags: string[]
  source: VisitSource
}

export interface AtlasTrip {
  id: string
  title: string
  startDate: string | null
  endDate: string | null
  notes: string | null
  color: string | null
}

/** The marks a named pin can wear on the map. */
export type PinIcon = 'home' | 'work' | 'star' | 'heart' | 'pin'

/**
 * One of your own named places — home, the office — as opposed to somewhere you
 * visited on a date. Exactly one may have `isHome`.
 */
export interface AtlasPin {
  id: string
  label: string
  icon: PinIcon
  lat: number
  lng: number
  cityName: string | null
  countryCode: string | null
  countryName: string | null
  isHome: boolean
}

/** Somewhere you want to go. Rendered on the globe in its own colour. */
export interface AtlasWish {
  id: string
  placeId: string
  note: string | null
  createdAt: number
}

/**
 * The entire diary in one response. Deliberately small (a few hundred KB even
 * for a life's worth of travel) so the client fetches it once and then does
 * all zooming, filtering and timeline scrubbing locally — no network on pan,
 * which is what keeps it usable on mobile data.
 */
export interface AtlasPayload {
  places: AtlasPlace[]
  visits: AtlasVisit[]
  trips: AtlasTrip[]
  wishes: AtlasWish[]
  pins: AtlasPin[]
  generatedAt: number
}

/** A geocoder hit shown in the add-place search box. */
export interface GeocodeResult {
  name: string
  label: string
  lat: number
  lng: number
  countryCode: string | null
  countryName: string | null
  cityName: string | null
  osmId: string | null
  kind: PlaceKind
  /**
   * OpenStreetMap's own classification, e.g. `historic` / `monument`. Carried
   * through so tags can be derived from it without a second lookup — see
   * src/lib/osmTags.ts.
   */
  osmKey: string | null
  osmValue: string | null
}

export interface PhotoResult {
  photoUrl: string | null
  photoAttribution: string | null
  photoSource: PhotoSource | null
}

export interface ApiError {
  error: string
  detail?: string
}

/** One approved row of a bulk CSV import. Flat, because a sheet row is flat. */
export interface BulkImportEntry {
  /** The client's row identifier, echoed back so results can be matched up. */
  rowId: string
  name: string
  lat: number
  lng: number
  visitedOn: string
  precision: DatePrecision
  endedOn?: string | null
  title?: string | null
  notes?: string | null
  rating?: number | null
  tags?: string[]
  /** Set on the review screen, so a whole sheet can be filed as one journey. */
  tripId?: string | null
  cityName?: string | null
  countryName?: string | null
  countryCode?: string | null
}

/** What became of each row. `ok: false` rows are the only ones left to fix. */
export interface BulkImportRowResult {
  rowId: string
  ok: boolean
  visitId?: string
  placeId?: string
  error?: string
}

export interface BulkImportResponse {
  created: number
  failed: number
  results: BulkImportRowResult[]
}

/** Payload for creating or updating a diary entry from the UI. */
export interface VisitInput {
  place: {
    id?: string
    name: string
    kind: PlaceKind
    lat: number
    lng: number
    countryCode?: string | null
    countryName?: string | null
    cityName?: string | null
    osmId?: string | null
    photoUrl?: string | null
    /** The photo came with the place or a lookup, so it never replaces one you chose. */
    photoAuto?: boolean
    /** You asked for that lookup, so it replaces a photo that was found, never one you chose. */
    photoAsked?: boolean
  }
  visitedOn: string
  endedOn?: string | null
  precision: DatePrecision
  title?: string | null
  notes?: string | null
  rating?: number | null
  tags?: string[]
  tripId?: string | null
}

/**
 * The reminders a device can ask for.
 *
 *  - `onThisDay`  a morning notification when today is the anniversary of a
 *                 dated visit in an earlier year
 *  - `monthly`    on the 1st, where you were in this month in past years
 *  - `wishlist`   on Sundays now and then, a place from the wishlist
 */
export type PushKind = 'onThisDay' | 'monthly' | 'wishlist'
export const PUSH_KINDS: readonly PushKind[] = ['onThisDay', 'monthly', 'wishlist']

/** One device's notification settings, as the server holds them. */
export interface PushPrefs {
  timezone: string
  notifyHour: number
  kinds: PushKind[]
  discreet: boolean
}

/** What the server tells the settings screen about notifications. */
export interface PushConfig {
  /** False until VAPID keys are set on the deployment. */
  configured: boolean
  publicKey: string | null
}

/** The JSON the service worker receives in a push and turns into a notification. */
export interface PushMessage {
  title: string
  body: string
  /** Where tapping it goes, always a same-origin path. */
  url: string
  /** Replaces an earlier notification with the same tag, and counts as one unread. */
  tag: string
}

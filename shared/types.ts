/**
 * The API contract between the browser and the Netlify Functions.
 *
 * Imported by both `src/` and `netlify/functions/`, so it must stay free of
 * any runtime dependency — types only, no imports from drizzle or react.
 */

export type PlaceKind = 'country' | 'city' | 'spot'
export type DatePrecision = 'day' | 'month' | 'year'
export type VisitSource = 'manual' | 'takeout' | 'seed'
export type PhotoSource = 'manual' | 'local' | 'wikimedia' | 'staticmap'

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

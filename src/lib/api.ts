import type {
  AtlasPayload,
  AtlasTrip,
  AtlasPin,
  AtlasWish,
  BulkImportEntry,
  BulkImportResponse,
  GeocodeResult,
  PhotoResult,
  VisitInput,
} from '@shared/types'

/**
 * The only way the browser talks to anything.
 *
 * Every third-party service (geocoding, photo lookup) is reached through our
 * own functions, so no credential is ever present in this bundle and the
 * upstream services never see the user's IP.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfter?: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** Raised on 401 so the app can drop back to the passcode screen. */
export class UnauthorizedError extends ApiError {
  constructor() {
    super(401, 'unauthorized', 'Session expired')
    this.name = 'UnauthorizedError'
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    // The session lives in an HttpOnly cookie, so it must ride along.
    credentials: 'same-origin',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  })

  if (res.status === 401) throw new UnauthorizedError()

  if (!res.ok) {
    let code = 'request_failed'
    let detail = res.statusText
    let retryAfter: number | undefined
    try {
      const body = await res.json()
      code = body.error ?? code
      detail = body.detail ?? body.error ?? detail
      retryAfter = body.retryAfter
    } catch {
      /* non-JSON error body; keep the status text */
    }
    throw new ApiError(res.status, code, detail, retryAfter)
  }

  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** Rows sent per request when importing. */
export const IMPORT_PART = 100

export const api = {
  session: () =>
    request<{ authenticated: boolean; publicRead: boolean }>('/api/session'),

  login: (passcode: string) =>
    request<{ authenticated: boolean }>('/api/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),

  logout: () => request<{ authenticated: boolean }>('/api/logout', { method: 'POST' }),

  atlas: () => request<AtlasPayload>('/api/atlas'),

  createVisit: (input: VisitInput) =>
    request<{ visit: unknown; placeId: string }>('/api/visits', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateVisit: (id: string, input: VisitInput) =>
    request<{ visit: unknown; placeId: string }>(`/api/visits/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteVisit: (id: string) =>
    request<{ deleted: string }>(`/api/visits/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  /** Removes many entries in one request — one round trip, one outcome. */
  deleteVisits: (ids: string[]) =>
    request<{ deleted: number; deletedPlaces: number }>('/api/visits', {
      method: 'DELETE',
      body: JSON.stringify({ ids }),
    }),

  /**
   * Changes when / which trip / which tags on many entries at once.
   * `addTags` merges instead of replacing, so a backfill cannot clobber your own.
   */
  patchVisits: (
    ids: string[],
    set: {
      visitedOn?: string
      precision?: 'day' | 'month' | 'year'
      tripId?: string | null
      tags?: string[]
      addTags?: string[]
    },
  ) =>
    request<{ updated: number }>('/api/visits', {
      method: 'PATCH',
      body: JSON.stringify({ ids, set }),
    }),

  trips: () => request<{ trips: AtlasTrip[] }>('/api/trips'),

  createTrip: (body: Partial<AtlasTrip> & { title: string }) =>
    request<{ trip: AtlasTrip }>('/api/trips', { method: 'POST', body: JSON.stringify(body) }),

  /** Renaming exists so a typo in a trip name does not mean recreating it. */
  updateTrip: (id: string, body: Partial<AtlasTrip> & { title: string }) =>
    request<{ trip: AtlasTrip }>(`/api/trips/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  /** The trip goes; its entries survive, ungrouped (visits.trip_id is SET NULL). */
  deleteTrip: (id: string) =>
    request<{ deleted: string }>(`/api/trips/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  /**
   * `preferredCountries` are the ones already in the diary. They only break ties
   * in the server's ranking, but they are what makes searching for a place in a
   * country you travel to often land on the right one.
   */
  geocode: (query: string, signal?: AbortSignal, preferredCountries?: string[]) => {
    const q = new URLSearchParams({ q: query })
    if (preferredCountries?.length) q.set('in', preferredCountries.join(','))
    return request<{ results: GeocodeResult[] }>(`/api/geocode?${q}`, { signal })
  },

  reverseGeocode: (lat: number, lng: number, signal?: AbortSignal) =>
    request<{ results: GeocodeResult[] }>(`/api/geocode?lat=${lat}&lng=${lng}`, { signal }),

  /** Named places near a coordinate, nearest first — what a dropped pin offers. */
  nearby: (lat: number, lng: number, limit = 8, signal?: AbortSignal) =>
    request<{ results: GeocodeResult[] }>(
      `/api/geocode?lat=${lat}&lng=${lng}&limit=${limit}`,
      { signal },
    ),

  createPin: (body: Omit<AtlasPin, 'id'>) =>
    request<{ pin: AtlasPin }>('/api/pins', { method: 'POST', body: JSON.stringify(body) }),

  updatePin: (id: string, body: Omit<AtlasPin, 'id'>) =>
    request<{ pin: AtlasPin }>(`/api/pins/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deletePin: (id: string) =>
    request<{ deleted: string }>(`/api/pins/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  addWish: (place: VisitInput['place'], note?: string | null) =>
    request<{ wish: AtlasWish }>('/api/wishlist', {
      method: 'POST',
      body: JSON.stringify({ place, note: note ?? null }),
    }),

  removeWish: (id: string) =>
    request<{ deleted: string }>(`/api/wishlist/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  findPhoto: (params: { placeId?: string; name?: string; lat?: number; lng?: number; refresh?: boolean }) => {
    const q = new URLSearchParams()
    if (params.placeId) q.set('placeId', params.placeId)
    if (params.name) q.set('name', params.name)
    if (params.lat !== undefined) q.set('lat', String(params.lat))
    if (params.lng !== undefined) q.set('lng', String(params.lng))
    if (params.refresh) q.set('refresh', '1')
    return request<PhotoResult>(`/api/photo?${q}`, { method: 'POST' })
  },

  /**
   * Uploads your own photo for a place.
   *
   * The `File` is sent as the raw request body with its own MIME type as the
   * `Content-Type`, rather than wrapped in `FormData`. There is nothing else to
   * send, so multipart would only add a parser on the server for no gain.
   */
  uploadPhoto: (placeId: string, file: File) =>
    request<{ ok: true; photoUrl: string; bytes: number }>(
      `/api/photo/upload?placeId=${encodeURIComponent(placeId)}`,
      { method: 'POST', body: file, headers: { 'Content-Type': file.type } },
    ),

  /** Removes an uploaded photo and clears the place's photo fields. */
  removePhoto: (placeId: string) =>
    request<{ ok: true; photoUrl: null }>(
      `/api/photo/upload?placeId=${encodeURIComponent(placeId)}`,
      { method: 'DELETE' },
    ),

  /**
   * Folds one duplicate place into another.
   *
   * Every visit on `dropId` moves to `keepId` and the empty row goes. Nothing
   * about the visits themselves changes. Refused as `photo_would_be_deleted` when it
   * would delete a photo you uploaded, until `deletePhoto` says that is fine.
   */
  mergePlaces: (keepId: string, dropId: string, deletePhoto = false) =>
    request<{ ok: true; keepId: string; dropId: string; movedVisits: number }>(
      '/api/places/merge',
      { method: 'POST', body: JSON.stringify({ keepId, dropId, deletePhoto }) },
    ),

  /** Writes a reviewed spreadsheet. Reports on every row, pass or fail. */
  importBulk: async (entries: BulkImportEntry[]): Promise<BulkImportResponse> => {
    // In parts, so a long spreadsheet cannot run into the server's time limit.
    const results: BulkImportResponse['results'] = []
    for (let i = 0; i < entries.length; i += IMPORT_PART) {
      try {
        const part = await request<BulkImportResponse>('/api/import/bulk', {
          method: 'POST',
          body: JSON.stringify({ entries: entries.slice(i, i + IMPORT_PART) }),
        })
        results.push(...part.results)
      } catch (err) {
        if (i === 0) throw err
        // Earlier parts are saved, so say which rows are not instead of failing them all.
        results.push(...entries.slice(i).map((e) => ({ rowId: e.rowId, ok: false, error: 'The import stopped before this row was confirmed.' })))
        break
      }
    }
    const created = results.filter((r) => r.ok).length
    return { created, failed: results.length - created, results }
  },

  /** Removes every entry any CSV import ever created. */
  undoBulkImport: () =>
    request<{ deletedVisits: number; deletedPlaces: number }>('/api/import/bulk', {
      method: 'DELETE',
    }),

  exportUrl: (format: 'json' | 'geojson' = 'json') => `/api/export?format=${format}`,
}

import { centroid, haversineKm } from './geo'

/**
 * Google Takeout photo-metadata parsing.
 *
 * This exists because the Google Photos API cannot do what it looks like it
 * should: the `photoslibrary.readonly` scope was removed on 2025-03-31, the
 * Picker API hands back URLs that expire in ~60 minutes, and Google
 * deliberately withholds GPS coordinates through the API for privacy.
 *
 * Takeout, however, ships a `.json` sidecar next to every photo containing
 * exactly the two fields we want — where and when. Reading those gives the
 * whole history in one pass instead of a photo picker, and no image bytes are
 * ever touched or stored.
 */

export interface TakeoutPoint {
  lat: number
  lng: number
  /** Unix seconds. */
  at: number
  title: string
}

export interface TakeoutCluster {
  id: string
  lat: number
  lng: number
  /** ISO yyyy-mm-dd. */
  date: string
  photoCount: number
  /** Filled in later by reverse geocoding. */
  name?: string
  cityName?: string | null
  countryName?: string | null
  countryCode?: string | null
  include: boolean
}

interface Sidecar {
  title?: string
  photoTakenTime?: { timestamp?: string }
  creationTime?: { timestamp?: string }
  geoData?: { latitude?: number; longitude?: number }
  geoDataExif?: { latitude?: number; longitude?: number }
}

/** Photos with no location write 0,0 rather than omitting the field. */
function hasFix(geo?: { latitude?: number; longitude?: number }): boolean {
  if (!geo) return false
  const { latitude, longitude } = geo
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return false
  if (latitude === 0 && longitude === 0) return false
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
}

export function parseSidecar(raw: string, fallbackName: string): TakeoutPoint | null {
  let data: Sidecar
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }

  const geo = hasFix(data.geoData)
    ? data.geoData
    : hasFix(data.geoDataExif)
      ? data.geoDataExif
      : null
  if (!geo) return null

  const stamp = Number(data.photoTakenTime?.timestamp ?? data.creationTime?.timestamp)
  if (!Number.isFinite(stamp) || stamp <= 0) return null

  return {
    lat: geo.latitude!,
    lng: geo.longitude!,
    at: stamp,
    title: data.title ?? fallbackName,
  }
}

export interface ParseSummary {
  points: TakeoutPoint[]
  filesRead: number
  filesWithoutLocation: number
  filesUnparsed: number
}

export async function parseFiles(files: File[]): Promise<ParseSummary> {
  const points: TakeoutPoint[] = []
  let filesWithoutLocation = 0
  let filesUnparsed = 0

  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.json')) continue
    let text: string
    try {
      text = await file.text()
    } catch {
      filesUnparsed++
      continue
    }

    // Skip Takeout's own manifests, which are JSON but not photo sidecars.
    if (/^(archive_browser|print-subscriptions|shared_album_comments|user-generated-memory-titles)/i.test(file.name)) {
      continue
    }

    const point = parseSidecar(text, file.name.replace(/\.json$/i, ''))
    if (point) points.push(point)
    else filesWithoutLocation++
  }

  points.sort((a, b) => a.at - b.at)
  return { points, filesRead: files.length, filesWithoutLocation, filesUnparsed }
}

/** Two photos count as the same visit if within this distance on the same day. */
const CLUSTER_RADIUS_KM = 12

function isoDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10)
}

/**
 * Groups photos into candidate visits by day and proximity.
 *
 * Without this, a weekend in Jaipur with 200 photos would become 200 diary
 * entries stacked on the same dot.
 */
export function clusterPoints(points: TakeoutPoint[]): TakeoutCluster[] {
  const byDay = new Map<string, TakeoutPoint[]>()
  for (const point of points) {
    const day = isoDate(point.at)
    const list = byDay.get(day)
    if (list) list.push(point)
    else byDay.set(day, [point])
  }

  const clusters: TakeoutCluster[] = []

  for (const [date, dayPoints] of byDay) {
    const groups: TakeoutPoint[][] = []

    for (const point of dayPoints) {
      const home = groups.find((group) => {
        const c = centroid(group)
        return haversineKm(c, point) <= CLUSTER_RADIUS_KM
      })
      if (home) home.push(point)
      else groups.push([point])
    }

    for (const [i, group] of groups.entries()) {
      const c = centroid(group)
      clusters.push({
        id: `${date}-${i}`,
        lat: Number(c.lat.toFixed(5)),
        lng: Number(c.lng.toFixed(5)),
        date,
        photoCount: group.length,
        include: true,
      })
    }
  }

  return clusters.sort((a, b) => a.date.localeCompare(b.date))
}

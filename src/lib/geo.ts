export const EARTH_RADIUS_KM = 6371

const toRad = (deg: number) => (deg * Math.PI) / 180
const toDeg = (rad: number) => (rad * 180) / Math.PI

export interface LngLat {
  lng: number
  lat: number
}

/** Great-circle distance in kilometres. */
export function haversineKm(a: LngLat, b: LngLat): number {
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)

  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Points along the great circle between two coordinates.
 *
 * A straight line in map coordinates is wrong on a globe — Delhi to Singapore
 * drawn as a straight segment cuts through the surface. Slerp gives the arc
 * that actually lies on the sphere, which is what makes the journey lines read
 * as flight paths.
 */
export function greatCircle(a: LngLat, b: LngLat, segments = 64): [number, number][] {
  const lat1 = toRad(a.lat)
  const lng1 = toRad(a.lng)
  const lat2 = toRad(b.lat)
  const lng2 = toRad(b.lng)

  const d =
    2 *
    Math.asin(
      Math.min(
        1,
        Math.sqrt(
          Math.sin((lat2 - lat1) / 2) ** 2 +
            Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2,
        ),
      ),
    )

  // Coincident points have no defined arc.
  if (d === 0 || !Number.isFinite(d)) return [[a.lng, a.lat]]

  const points: [number, number][] = []
  for (let i = 0; i <= segments; i++) {
    const f = i / segments
    const A = Math.sin((1 - f) * d) / Math.sin(d)
    const B = Math.sin(f * d) / Math.sin(d)

    const x = A * Math.cos(lat1) * Math.cos(lng1) + B * Math.cos(lat2) * Math.cos(lng2)
    const y = A * Math.cos(lat1) * Math.sin(lng1) + B * Math.cos(lat2) * Math.sin(lng2)
    const z = A * Math.sin(lat1) + B * Math.sin(lat2)

    points.push([toDeg(Math.atan2(y, x)), toDeg(Math.atan2(z, Math.hypot(x, y)))])
  }

  return points
}

/**
 * Splits an arc that crosses the antimeridian into separate segments.
 *
 * On the flat (zoomed-in) projection an uncorrected Tokyo->San Francisco arc
 * draws a line all the way back across the entire world map. On the globe it is
 * harmless, but the same GeoJSON feeds both, so it is fixed once here.
 */
export function splitAntimeridian(points: [number, number][]): [number, number][][] {
  if (points.length < 2) return [points]

  const segments: [number, number][][] = []
  let current: [number, number][] = [points[0]!]

  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!
    const curr = points[i]!
    if (Math.abs(curr[0] - prev[0]) > 180) {
      segments.push(current)
      current = [curr]
    } else {
      current.push(curr)
    }
  }

  segments.push(current)
  return segments.filter((s) => s.length > 1)
}

/** Mean of a set of coordinates, computed on the unit sphere. */
export function centroid(points: LngLat[]): LngLat {
  if (!points.length) return { lng: 0, lat: 0 }
  if (points.length === 1) return points[0]!

  // Averaging degrees breaks across the antimeridian (e.g. Fiji), so average
  // the 3D unit vectors and project back.
  let x = 0
  let y = 0
  let z = 0
  for (const p of points) {
    const lat = toRad(p.lat)
    const lng = toRad(p.lng)
    x += Math.cos(lat) * Math.cos(lng)
    y += Math.cos(lat) * Math.sin(lng)
    z += Math.sin(lat)
  }
  const n = points.length
  x /= n
  y /= n
  z /= n

  return {
    lng: toDeg(Math.atan2(y, x)),
    lat: toDeg(Math.atan2(z, Math.hypot(x, y))),
  }
}

/** ISO 3166-1 alpha-2 -> flag emoji, via regional indicator symbols. */
export function flagEmoji(countryCode: string | null | undefined): string {
  if (!countryCode || countryCode.length !== 2) return '🏳️'
  const base = 0x1f1e6
  const chars = countryCode
    .toUpperCase()
    .split('')
    .map((c) => base + (c.charCodeAt(0) - 65))
  if (chars.some((c) => c < base || c > base + 25)) return '🏳️'
  return String.fromCodePoint(...chars)
}

export function formatKm(km: number): string {
  if (km < 1) return '<1 km'
  if (km < 1000) return `${Math.round(km)} km`
  return `${Math.round(km).toLocaleString()} km`
}

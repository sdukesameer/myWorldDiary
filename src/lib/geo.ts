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
 * How far an arc bows away from the direct path, as a fraction of its own
 * angular length. 0.22 lifts a Delhi–London leg into a clear sweep while
 * leaving a Delhi–Jaipur hop almost straight — the bulge stays proportional
 * so short and long legs look like the same family of curve.
 */
const BOW_RATIO = 0.22
/** ~17°. Past this a transcontinental arc starts to look like a circle. */
const MAX_BOW_RADIANS = 0.3

/**
 * An elliptical flight-path arc between two coordinates.
 *
 * `greatCircle` returns the true geodesic, which is the *shortest* path — and
 * because MapLibre paints lines flat on the surface, the shortest path renders
 * as a nearly straight streak across the globe. Airline maps and Google Earth
 * do not draw the geodesic for exactly this reason: a curve reads as a journey,
 * a straight line reads as a border.
 *
 * So each point of the geodesic is rotated off it towards the normal of the
 * great-circle plane by `sin(pi * f)` — zero at both ends, maximum in the
 * middle. Rotating about the plane normal keeps every point exactly on the
 * sphere (unlike lifting the midpoint, which would sink the line underground
 * at the tilted camera angles the globe allows), and the sine envelope is what
 * makes the result read as a smooth ellipse rather than a kinked triangle.
 *
 * The bow always goes to the same side relative to travel direction, which has
 * a useful side effect: an outbound leg and the return leg curve apart instead
 * of overdrawing each other, so a round trip is visible as two lines.
 */
export function bowedArc(a: LngLat, b: LngLat, segments = 64): [number, number][] {
  const u = toVec(a)
  const v = toVec(b)

  // Angular separation, via the cross product: stable for the tiny angles a
  // city-to-city hop produces, where acos(dot) loses most of its precision.
  const cross = crossProduct(u, v)
  const crossLen = Math.hypot(cross[0], cross[1], cross[2])
  const d = Math.atan2(crossLen, dot(u, v))

  // Coincident, or exactly antipodal — no single arc is defined either way.
  if (!Number.isFinite(d) || d === 0 || crossLen < 1e-12) return [[a.lng, a.lat]]

  // Unit normal to the great-circle plane. At any point on that circle this
  // direction is tangent to the sphere and perpendicular to the path, so
  // rotating towards it displaces the point sideways along the surface.
  const n: Vec3 = [cross[0] / crossLen, cross[1] / crossLen, cross[2] / crossLen]
  const bow = Math.min(d * BOW_RATIO, MAX_BOW_RADIANS)

  const sinD = Math.sin(d)
  const points: [number, number][] = []

  for (let i = 0; i <= segments; i++) {
    const f = i / segments

    // Slerp along the geodesic.
    const A = Math.sin((1 - f) * d) / sinD
    const B = Math.sin(f * d) / sinD
    const p: Vec3 = [A * u[0] + B * v[0], A * u[1] + B * v[1], A * u[2] + B * v[2]]

    // Then swing it out of the plane. p is a unit vector perpendicular to n,
    // so p*cos + n*sin is another unit vector — still on the sphere.
    const theta = bow * Math.sin(Math.PI * f)
    const c = Math.cos(theta)
    const s = Math.sin(theta)
    points.push(toLngLat([p[0] * c + n[0] * s, p[1] * c + n[1] * s, p[2] * c + n[2] * s]))
  }

  return points
}

type Vec3 = [number, number, number]

function toVec({ lng, lat }: LngLat): Vec3 {
  const la = toRad(lat)
  const lo = toRad(lng)
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]
}

function toLngLat([x, y, z]: Vec3): [number, number] {
  return [toDeg(Math.atan2(y, x)), toDeg(Math.atan2(z, Math.hypot(x, y)))]
}

function crossProduct(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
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

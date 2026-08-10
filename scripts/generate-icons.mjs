#!/usr/bin/env node
/**
 * Generates the app icons as real PNGs, plus a favicon.ico.
 *
 * iOS requires a PNG for apple-touch-icon (it ignores SVG), and "Add to Home
 * Screen" falls back to a blurry screenshot without one. Rasterising here with
 * zlib keeps it a zero-dependency, reproducible build step rather than a
 * binary checked into the repo.
 *
 * The .ico matters more than it looks. The page used to declare only
 * `rel="icon" type="image/svg+xml"`, which modern browsers honour — but plenty
 * of things that show a site's icon do not read SVG and do not read the <link>
 * either: they request /favicon.ico at the root, get the SPA's 404, and draw a
 * broken-image placeholder. That is what a "crashed icon" in a link preview,
 * a bookmark bar or a pinned tab actually is.
 *
 * Run: node scripts/generate-icons.mjs
 */
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const publicDir = join(fileURLToPath(new URL('..', import.meta.url)), 'public')
mkdirSync(publicDir, { recursive: true })

const BG = [5, 7, 15]
const OCEAN_A = [12, 74, 110]
const OCEAN_B = [56, 189, 248]
const LAND = [226, 232, 240]
const PIN = [251, 191, 36]

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t))

/**
 * Coarse landmass mask, built from overlapping ellipses rather than rectangles.
 *
 * Ellipses union into organic silhouettes; axis-aligned boxes plus noise read
 * as stripes at icon size, which is not what a globe looks like.
 * Each entry is [centreLat, centreLng, latRadius, lngRadius].
 */
const BLOBS = [
  [55, -100, 20, 36], // Canada
  [38, -98, 13, 24], // United States
  [66, -145, 8, 18], // Alaska
  [72, -42, 10, 17], // Greenland
  [16, -90, 7, 9], // Central America
  [-6, -60, 15, 15], // Amazon basin
  [-30, -63, 15, 10], // Southern cone
  [52, 15, 13, 25], // Europe
  [62, 30, 9, 22], // Scandinavia / west Russia
  [12, 12, 15, 16], // West Africa
  [2, 25, 14, 14], // Congo
  [-22, 26, 12, 12], // Southern Africa
  [28, 45, 10, 14], // Arabia
  [24, 79, 11, 12], // India
  [55, 85, 15, 45], // Siberia
  [38, 100, 14, 28], // Central / East Asia
  [2, 112, 9, 16], // Indonesia
  [-24, 134, 11, 19], // Australia
  [-42, 172, 5, 5], // New Zealand
]

/** Cheap value noise — deterministic, just enough to rough up the coastlines. */
function noise(lat, lng) {
  const a = Math.sin(lat * 0.7 + lng * 0.31) * 0.5
  const b = Math.sin(lat * 1.9 - lng * 0.77) * 0.3
  const c = Math.sin(lng * 2.3 + 1.7) * 0.2
  return a + b + c
}

/**
 * At 16 or 32 pixels across, nineteen landmasses plus coastline noise is not a
 * globe — it is dithered mush. The small sizes keep only the blobs big enough to
 * survive, grown slightly so they still read as continents.
 */
function blobsFor(size) {
  if (size > 48) return BLOBS
  return BLOBS.filter(([, , rLat]) => rLat >= 11).map(([cLat, cLng, rLat, rLng]) => [
    cLat,
    cLng,
    rLat * 1.25,
    rLng * 1.25,
  ])
}

function isLand(lat, lng, blobs) {
  for (const [cLat, cLng, rLat, rLng] of blobs) {
    // Longitudes wrap, so measure the shorter way round the sphere.
    let dLng = lng - cLng
    if (dLng > 180) dLng -= 360
    if (dLng < -180) dLng += 360

    const d = ((lat - cLat) / rLat) ** 2 + (dLng / rLng) ** 2
    if (d <= 1 + noise(lat, lng) * 0.18) return true
  }
  return false
}

function render(size) {
  const px = new Uint8Array(size * size * 4)
  const blobs = blobsFor(size)
  const c = size / 2
  // Small icons are drawn edge to edge: at 16px, a 20% margin throws away more
  // than half the pixels the globe had to work with.
  const r = size <= 48 ? size * 0.47 : size * 0.4
  // Light from the upper left, so the sphere reads as a sphere.
  const lightX = -0.45
  const lightY = -0.5
  const lightZ = 0.74

  const set = (x, y, [red, green, blue], alpha = 255) => {
    const i = (y * size + x) * 4
    px[i] = red
    px[i + 1] = green
    px[i + 2] = blue
    px[i + 3] = alpha
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - c) / r
      const dy = (y - c) / r
      const d2 = dx * dx + dy * dy

      if (d2 > 1) {
        // Outside the globe: background plus a soft atmospheric halo.
        const glow = Math.max(0, 1 - (Math.sqrt(d2) - 1) * 3.2)
        set(x, y, mix(BG, OCEAN_B, glow * 0.22))
        continue
      }

      const dz = Math.sqrt(1 - d2)
      const shade = Math.max(0.18, dx * lightX + dy * lightY + dz * lightZ)

      // Unproject the sphere surface back to lat/lng, with a slight tilt so
      // India (the seed data's centre of gravity) faces the viewer.
      const lat = Math.asin(Math.max(-1, Math.min(1, dy * -1))) * (180 / Math.PI)
      const lng = Math.atan2(dx, dz) * (180 / Math.PI) + 78

      const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180
      const base = isLand(lat, wrapped, blobs) ? LAND : mix(OCEAN_A, OCEAN_B, (dz + 1) / 2.6)

      // Rim light along the terminator.
      const rim = Math.pow(1 - dz, 3) * 0.55
      set(x, y, mix(base.map((v) => Math.round(v * shade)), OCEAN_B, rim))
    }
  }

  // A single gold pin, the same colour the globe uses for visited places. It is
  // the only thing distinguishing this from any other blue globe, so at small
  // sizes it gets proportionally bigger rather than vanishing.
  const pinX = Math.round(c + r * 0.16)
  const pinY = Math.round(c - r * 0.2)
  const pinR = Math.max(2, size * (size <= 48 ? 0.13 : 0.055))
  for (let y = Math.floor(pinY - pinR); y <= Math.ceil(pinY + pinR); y++) {
    for (let x = Math.floor(pinX - pinR); x <= Math.ceil(pinX + pinR); x++) {
      if (x < 0 || y < 0 || x >= size || y >= size) continue
      const dist = Math.hypot(x - pinX, y - pinY)
      if (dist > pinR) continue
      // Antialias the edge so it does not look jagged at 180px.
      const alpha = Math.min(1, (pinR - dist) * 1.6)
      const i = (y * size + x) * 4
      const existing = [px[i], px[i + 1], px[i + 2]]
      set(x, y, mix(existing, PIN, alpha))
    }
  }

  return px
}

function crc32(buf) {
  let c
  const table = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  let crc = 0xffffffff
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function toPng(px, size) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  // Filter byte 0 (None) per scanline — the image is small and deflate handles it.
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    Buffer.from(px.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1)
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * Wraps PNGs in an ICO container.
 *
 * ICO is a directory of images, and since Vista each entry may be a whole PNG
 * rather than a raw DIB — which is what makes writing one here a matter of
 * concatenating the PNGs we already have behind a 6-byte header and a 16-byte
 * entry each. A `height` byte of 0 would mean 256; nothing here is that large.
 */
function toIco(images) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type 1 = icon
  header.writeUInt16LE(images.length, 4)

  const directory = Buffer.alloc(16 * images.length)
  let offset = header.length + directory.length

  images.forEach(({ size, png }, i) => {
    const at = i * 16
    directory[at] = size >= 256 ? 0 : size
    directory[at + 1] = size >= 256 ? 0 : size
    directory[at + 2] = 0 // palette size; 0 for truecolour
    directory[at + 3] = 0 // reserved
    directory.writeUInt16LE(1, at + 4) // colour planes
    directory.writeUInt16LE(32, at + 6) // bits per pixel
    directory.writeUInt32LE(png.length, at + 8)
    directory.writeUInt32LE(offset, at + 12)
    offset += png.length
  })

  return Buffer.concat([header, directory, ...images.map((i) => i.png)])
}

const pngFor = (size) => toPng(render(size), size)

for (const [name, size] of [
  ['favicon-16.png', 16],
  ['favicon-32.png', 32],
  ['apple-touch-icon.png', 180],
  ['icon-192.png', 192],
  ['icon-512.png', 512],
]) {
  writeFileSync(join(publicDir, name), pngFor(size))
  console.log(`✔ ${name} (${size}×${size})`)
}

// 48 is included for Windows taskbar and desktop shortcuts, which pick the
// largest entry they can use and look poor scaling 32 up to it.
const ico = toIco([16, 32, 48].map((size) => ({ size, png: pngFor(size) })))
writeFileSync(join(publicDir, 'favicon.ico'), ico)
console.log(`✔ favicon.ico (16, 32, 48 — ${(ico.length / 1024).toFixed(1)}KB)`)

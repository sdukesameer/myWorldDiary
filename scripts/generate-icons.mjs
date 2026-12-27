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

/** The dark theme's card colour and accent, from src/index.css. */
const TILE = [12, 17, 34]
const MARK = [76, 201, 240]

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t))

/* The mark, in the units of the SVG in src/components/Logo.tsx and public/icon.svg:
   a globe, and one dashed journey over it. Change one and change all three. */
const CENTRE = [20, 21]
const RADIUS = 10.5
const MERIDIAN = 4.6
const ROUTE = [[6.5, 13.5], [12, 3], [28, 2], [33.5, 10.5]]
const DASH = 2.2
const GAP = 3.4

/** Points along the route with the distance travelled to each. */
const route = []
for (let i = 0; i <= 200; i++) {
  const t = i / 200
  const u = 1 - t
  const [x, y] = [0, 1].map(
    (k) => u ** 3 * ROUTE[0][k] + 3 * u * u * t * ROUTE[1][k] + 3 * u * t * t * ROUTE[2][k] + t ** 3 * ROUTE[3][k],
  )
  const last = route[i - 1]
  route.push({ x, y, along: last ? last.along + Math.hypot(x - last.x, y - last.y) : 0 })
}

const ellipse = Array.from({ length: 240 }, (_, i) => {
  const a = (i / 240) * Math.PI * 2
  return { x: CENTRE[0] + MERIDIAN * Math.cos(a), y: CENTRE[1] + RADIUS * Math.sin(a) }
})

const nearest = (points, x, y) => Math.min(...points.map((p) => Math.hypot(p.x - x, p.y - y)))

function render(size) {
  const px = new Uint8Array(size * size * 4)
  // A favicon has no room for dashes or fine lines: it gets a solid route, thicker
  // strokes and less margin. The others stay clear of a launcher's circular crop.
  const small = size <= 48
  const zoom = small ? 1.12 : 0.88
  const thick = small ? 3 : 1.8
  const thin = small ? 2 : 1.4
  const dashes = small ? route : route.filter((p) => p.along % (DASH + GAP) <= DASH)

  // The middle of the mark rather than of the globe, since the route reaches up.
  const [midX, midY] = [20.75, 18.2]
  const unit = (size / 40) * zoom

  for (let py = 0; py < size; py++) {
    for (let qx = 0; qx < size; qx++) {
      const x = (qx + 0.5 - size / 2) / unit + midX
      const y = (py + 0.5 - size / 2) / unit + midY
      /** How much of this pixel a stroke covers, which is what smooths its edge. */
      const cover = (distance, width) => Math.max(0, Math.min(1, (width / 2 - distance) * unit + 0.5))

      const fromCentre = Math.hypot(x - CENTRE[0], y - CENTRE[1])
      const solid = Math.max(
        cover(Math.abs(fromCentre - RADIUS), thick),
        cover(nearest(dashes, x, y), thick),
        cover(Math.hypot(x - ROUTE[3][0], y - ROUTE[3][1]), small ? 6 : 4.8),
      )
      const faint =
        fromCentre > RADIUS ? 0 : Math.max(cover(Math.abs(y - CENTRE[1]), thin), small ? 0 : cover(nearest(ellipse, x, y), thin))

      const [r, g, b] = mix(TILE, MARK, Math.max(solid, faint * 0.6))
      px.set([r, g, b, 255], (py * size + qx) * 4)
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

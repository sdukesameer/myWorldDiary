#!/usr/bin/env node
/**
 * Build guard: fails the build if any secret made it into the client bundle.
 *
 * The realistic way this happens is someone renaming a variable to VITE_* —
 * Vite inlines every VITE_* value into the JS as a literal string, where
 * anyone can read it with View Source. This turns "we promise not to" into
 * something the build actually enforces.
 *
 * Runs after `vite build` (see the "build" script in package.json).
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = join(root, 'dist')

// Load .env without a dependency — this script runs standalone in CI too.
function loadDotEnv() {
  const file = join(root, '.env')
  if (!existsSync(file)) return {}
  const out = {}
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    out[trimmed.slice(0, eq).trim()] = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, '')
  }
  return out
}

const SECRET_VARS = [
  'TURSO_AUTH_TOKEN',
  'TURSO_DATABASE_URL',
  'ADMIN_PASSCODE',
  'SESSION_SECRET',
  // Signs every notification. The public half is meant to be public; this is not.
  'VAPID_PRIVATE_KEY',
]

// Values short enough to appear by coincidence would produce false positives.
const MIN_SECRET_LENGTH = 8

const PLACEHOLDER = /^(change-me|your-|xxx|placeholder|todo)/i

const PATTERNS = [
  { name: 'Turso auth token', re: /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/ },
  { name: 'libsql connection URL', re: /libsql:\/\/[a-z0-9-]+\.turso\.io/i },
  { name: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'OpenAI-style key', re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'private key block', re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
]

function walk(dir) {
  const files = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) files.push(...walk(full))
    else files.push(full)
  }
  return files
}

if (!existsSync(dist)) {
  console.error('✖ check-bundle-secrets: dist/ not found. Run `vite build` first.')
  process.exit(1)
}

const dotenv = loadDotEnv()
const secrets = []
for (const name of SECRET_VARS) {
  const value = process.env[name] ?? dotenv[name]
  if (!value || value.length < MIN_SECRET_LENGTH || PLACEHOLDER.test(value)) continue
  secrets.push({ name, value })
}

const scannable = /\.(js|mjs|cjs|css|html|json|map|webmanifest|txt|svg)$/i
const files = walk(dist).filter((f) => scannable.test(f))
const findings = []

for (const file of files) {
  const content = readFileSync(file, 'utf8')
  const where = relative(root, file)

  for (const { name, value } of secrets) {
    // Never print the value itself — only which variable leaked and where.
    if (content.includes(value)) findings.push(`${where}: value of ${name}`)
  }
  for (const { name, re } of PATTERNS) {
    if (re.test(content)) findings.push(`${where}: looks like a ${name}`)
  }
}

if (findings.length) {
  console.error('\n✖ SECRET LEAK — refusing to ship this build.\n')
  for (const f of [...new Set(findings)]) console.error(`   ${f}`)
  console.error(
    '\n  Secrets belong in netlify/ (server-side, read via process.env), never in src/.\n' +
      '  Anything named VITE_* is inlined into the bundle and readable by anyone.\n',
  )
  process.exit(1)
}

const checked = secrets.length
console.log(
  `✔ check-bundle-secrets: ${files.length} files scanned, ` +
    `${checked} configured secret${checked === 1 ? '' : 's'} + ${PATTERNS.length} key patterns — clean.`,
)
if (checked === 0) {
  console.log(
    '  (No real secret values were available to scan for. The pattern checks still ran;\n' +
      '   on Netlify the env vars are present, so the exact-value check runs there too.)',
  )
}

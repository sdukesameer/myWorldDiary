#!/usr/bin/env node
/**
 * Fails the build if the production Content-Security-Policy is missing or has
 * quietly become the development one.
 *
 * The two policies are split deliberately — see the comments in public/_headers
 * and netlify.toml — and the whole arrangement rests on `dist/_headers` reaching
 * the deploy. If it ever does not (renamed, excluded from the publish directory,
 * a `public/` reshuffle), the site silently falls back to the netlify.toml
 * policy, which permits inline scripts. That is a security regression with no
 * visible symptom, which is exactly the kind worth spending a build step on.
 *
 * Run: node scripts/check-csp.mjs
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const headersFile = join(root, 'dist', '_headers')

function fail(message) {
  console.error(`\n✖ check-csp: ${message}\n`)
  process.exit(1)
}

if (!existsSync(headersFile)) {
  fail(
    'dist/_headers is missing, so production would fall back to the ' +
      "dev CSP in netlify.toml (which allows 'unsafe-inline' scripts).\n" +
      '  Expected public/_headers to be copied into dist/ by the Vite build.',
  )
}

const contents = readFileSync(headersFile, 'utf8')
const match = contents.match(/^\s*Content-Security-Policy:\s*(.+)$/mi)
if (!match) fail('dist/_headers has no Content-Security-Policy line.')

const policy = match[1].trim()

// The directive the whole split exists to protect.
const scriptSrc = policy.match(/script-src\s+([^;]+)/)?.[1]?.trim()
if (scriptSrc !== "'self'") {
  fail(
    `production script-src must be exactly "'self'", found "${scriptSrc ?? '(absent)'}".\n` +
      '  Anything looser and the production policy is no stricter than the dev one.',
  )
}

// connect-src is the directive that stops a compromised page exfiltrating the
// diary, so it is checked too rather than trusted to review.
const connectSrc = policy.match(/connect-src\s+([^;]+)/)?.[1]?.trim()
if (!connectSrc || connectSrc.includes('*')) {
  fail(`production connect-src must be an explicit allow-list, found "${connectSrc ?? '(absent)'}".`)
}

for (const directive of ['default-src', 'object-src', 'base-uri', 'frame-ancestors']) {
  if (!policy.includes(`${directive} `)) fail(`production CSP is missing ${directive}.`)
}

console.log(`✔ check-csp: production CSP present and strict (script-src ${scriptSrc}).`)

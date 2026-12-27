#!/usr/bin/env node
/**
 * Fails the build if the production Content-Security-Policy is missing, loosened, or
 * set a second time in netlify.toml.
 *
 * The policy lives in public/_headers alone, so it depends on `dist/_headers` reaching
 * the deploy and on nothing overriding it: Netlify takes a header set in both places
 * from netlify.toml. Neither mistake has a visible symptom, so the build checks both.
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
    'dist/_headers is missing, so production would have no CSP.\n' +
      '  Expected public/_headers to be copied into dist/ by the Vite build.',
  )
}

if (/^\s*Content-Security-Policy\s*=/im.test(readFileSync(join(root, 'netlify.toml'), 'utf8'))) {
  fail('netlify.toml sets a Content-Security-Policy, which replaces the one in public/_headers.')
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
      '  The app has no inline scripts, so nothing looser is needed.',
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

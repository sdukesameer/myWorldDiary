/**
 * Server-only environment access.
 *
 * Nothing in this file may ever be imported from `src/` — it reads secrets, and
 * anything reachable from the client bundle would end up readable via View
 * Source. The build guard in scripts/check-bundle-secrets.mjs enforces this.
 */

function required(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. ` +
        `Copy .env.example to .env for local dev, or set it in Netlify → ` +
        `Site configuration → Environment variables. See the README.`,
    )
  }
  return value
}

/**
 * The values in .env.example are public — they are in the repository. A
 * deployment still running on one of them is not protected by anything, so it is
 * refused outright rather than silently accepted.
 */
const PLACEHOLDER = /^(change-me|your-|xxx|placeholder|todo)/i

/**
 * Like `required`, but also rejects the example value and anything too short to
 * be a secret. Throws, so a misconfigured deploy fails closed (every gated
 * request is a 500) instead of signing sessions with a guessable key.
 */
function requiredSecret(name: string, minLength: number): string {
  const value = required(name)
  if (PLACEHOLDER.test(value) || value.length < minLength) {
    throw new Error(
      `Environment variable ${name} is a placeholder or shorter than ${minLength} characters. ` +
        `Set a real value — see .env.example.`,
    )
  }
  return value
}

export const env = {
  get databaseUrl() {
    return required('TURSO_DATABASE_URL')
  },
  get databaseAuthToken() {
    // Optional: a local file: URL during development needs no token.
    return process.env.TURSO_AUTH_TOKEN
  },
  get adminPasscode() {
    return requiredSecret('ADMIN_PASSCODE', 1)
  },
  get sessionSecret() {
    // HS256 is only as strong as its key: a short one can be brute-forced
    // offline from any single session cookie, after which sessions can be forged.
    return requiredSecret('SESSION_SECRET', 16)
  },
  get sessionTtlDays() {
    const raw = Number(process.env.SESSION_TTL_DAYS ?? 30)
    return Number.isFinite(raw) && raw > 0 ? raw : 30
  },
  /**
   * Whether anyone may read the diary without the passcode.
   *
   * Off unless explicitly set. Publishing a personal diary is not something a
   * deployment should start doing as a side effect of an upgrade — crawlers and
   * caches keep copies, so the decision has to be made once, deliberately, by
   * setting PUBLIC_READ=true.
   *
   * Even when on, this only opens *reads of your own data*. Every write stays
   * behind the passcode, and so do the geocoding and photo proxies: those make
   * outbound requests on this deployment's behalf, and an unauthenticated one is
   * an open relay that would get the free upstream services to block us.
   */
  get publicRead() {
    const raw = (process.env.PUBLIC_READ ?? '').trim().toLowerCase()
    return raw === 'true' || raw === '1'
  },

  get isProduction() {
    return process.env.NODE_ENV === 'production' || process.env.CONTEXT === 'production'
  },
}

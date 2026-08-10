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

export const env = {
  get databaseUrl() {
    return required('TURSO_DATABASE_URL')
  },
  get databaseAuthToken() {
    // Optional: a local file: URL during development needs no token.
    return process.env.TURSO_AUTH_TOKEN
  },
  get adminPasscode() {
    return required('ADMIN_PASSCODE')
  },
  get sessionSecret() {
    return required('SESSION_SECRET')
  },
  get sessionTtlDays() {
    const raw = Number(process.env.SESSION_TTL_DAYS ?? 30)
    return Number.isFinite(raw) && raw > 0 ? raw : 30
  },
  get isProduction() {
    return process.env.NODE_ENV === 'production' || process.env.CONTEXT === 'production'
  },
}

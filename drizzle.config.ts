import { defineConfig } from 'drizzle-kit'
import 'dotenv/config'

const url = process.env.TURSO_DATABASE_URL
const authToken = process.env.TURSO_AUTH_TOKEN

if (!url) {
  // `drizzle-kit generate` only reads db/schema.ts and never connects, so it
  // should still work before you have created a Turso database. `push` and
  // `studio` do connect — the warning is here so you notice you are pointed at
  // a throwaway local file rather than silently not touching your real data.
  console.warn(
    '\n⚠️  TURSO_DATABASE_URL is not set — falling back to a local file at ./.turso/local.db.\n' +
      '   Fine for `npm run db:generate`. For `db:push` / `db:studio`, copy .env.example\n' +
      '   to .env and fill in your Turso credentials (see the README).\n',
  )
}

export default defineConfig({
  schema: './db/schema.ts',
  out: './db/migrations',
  dialect: 'turso',
  dbCredentials: { url: url ?? 'file:./.turso/local.db', authToken },
  strict: true,
  verbose: true,
})

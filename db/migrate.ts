import 'dotenv/config'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'

const url = process.env.TURSO_DATABASE_URL
if (!url) {
  console.error(
    'TURSO_DATABASE_URL is not set. Copy .env.example to .env and fill it in — see the README.',
  )
  process.exit(1)
}

const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN })
const db = drizzle(client)

console.log(`Applying migrations to ${url.replace(/\/\/.*@/, '//')} ...`)
await migrate(db, { migrationsFolder: './db/migrations' })
console.log('✅ Migrations applied.')
client.close()

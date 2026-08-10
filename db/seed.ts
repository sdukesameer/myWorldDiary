import 'dotenv/config'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { eq } from 'drizzle-orm'
import * as schema from './schema.ts'

/**
 * Sample data so the globe has something on it the very first time you open
 * it. Everything here is written with source: 'seed', so you can wipe it in
 * one query once your own entries are in:
 *
 *   DELETE FROM visits WHERE source = 'seed';
 *
 * or run `npm run db:seed -- --clear`.
 */

const url = process.env.TURSO_DATABASE_URL
if (!url) {
  console.error(
    'TURSO_DATABASE_URL is not set. Copy .env.example to .env and fill it in — see the README.',
  )
  process.exit(1)
}

const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN })
const db = drizzle(client, { schema })

interface SeedEntry {
  place: string
  city: string
  country: string
  cc: string
  lat: number
  lng: number
  date: string
  title: string
  notes: string
  tags: string[]
  trip: string
}

const TRIPS = [
  { id: 'trp_seed_golden', title: 'Golden Triangle', startDate: '2024-01-11', endDate: '2024-01-18', color: '#f59e0b' },
  { id: 'trp_seed_coast', title: 'Down the West Coast', startDate: '2024-11-02', endDate: '2024-11-09', color: '#22d3ee' },
  { id: 'trp_seed_east', title: 'East & Onwards', startDate: '2025-06-14', endDate: '2025-06-27', color: '#a78bfa' },
]

const ENTRIES: SeedEntry[] = [
  { place: 'Jantar Mantar', city: 'New Delhi', country: 'India', cc: 'IN', lat: 28.6271, lng: 77.2166, date: '2024-01-13', title: 'Sundials at noon', notes: 'The instruments are far bigger in person than any photo suggests.', tags: ['history', 'unesco'], trip: 'trp_seed_golden' },
  { place: 'India Gate', city: 'New Delhi', country: 'India', cc: 'IN', lat: 28.6129, lng: 77.2295, date: '2024-01-13', title: 'Evening walk', notes: 'Ice cream carts and a lot of families out after sunset.', tags: ['monument'], trip: 'trp_seed_golden' },
  { place: "Humayun's Tomb", city: 'New Delhi', country: 'India', cc: 'IN', lat: 28.5933, lng: 77.2507, date: '2024-01-14', title: 'The blueprint for the Taj', notes: 'Quieter than expected. Worth the early start.', tags: ['history', 'unesco'], trip: 'trp_seed_golden' },
  { place: 'Hawa Mahal', city: 'Jaipur', country: 'India', cc: 'IN', lat: 26.9239, lng: 75.8267, date: '2024-01-15', title: 'Pink City mornings', notes: '953 windows, and the light comes through all of them at once.', tags: ['architecture'], trip: 'trp_seed_golden' },
  { place: 'Amber Fort', city: 'Jaipur', country: 'India', cc: 'IN', lat: 26.9855, lng: 75.8513, date: '2024-01-16', title: 'Up on the ridge', notes: 'Mirror hall was the highlight.', tags: ['history', 'fort'], trip: 'trp_seed_golden' },
  { place: 'Taj Mahal', city: 'Agra', country: 'India', cc: 'IN', lat: 27.1751, lng: 78.0421, date: '2024-01-17', title: 'Sunrise, finally', notes: 'Got there at 6am. Worth every minute of the queue.', tags: ['unesco', 'bucket-list'], trip: 'trp_seed_golden' },
  { place: 'Gateway of India', city: 'Mumbai', country: 'India', cc: 'IN', lat: 18.922, lng: 72.8347, date: '2024-11-03', title: 'Arrival', notes: 'Straight off the train and down to the water.', tags: ['monument'], trip: 'trp_seed_coast' },
  { place: 'Baga Beach', city: 'Goa', country: 'India', cc: 'IN', lat: 15.5553, lng: 73.7517, date: '2024-11-06', title: 'Four days of nothing', notes: 'Did very little. That was the point.', tags: ['beach'], trip: 'trp_seed_coast' },
  { place: 'Victoria Memorial', city: 'Kolkata', country: 'India', cc: 'IN', lat: 22.5448, lng: 88.3426, date: '2025-06-15', title: 'White marble, green lawns', notes: 'Went twice — once at midday, once at dusk.', tags: ['history'], trip: 'trp_seed_east' },
  { place: 'Burj Khalifa', city: 'Dubai', country: 'United Arab Emirates', cc: 'AE', lat: 25.1972, lng: 55.2744, date: '2025-06-20', title: 'Layover, well spent', notes: 'Level 148. The desert just goes on.', tags: ['skyline'], trip: 'trp_seed_east' },
  { place: 'Marina Bay Sands', city: 'Singapore', country: 'Singapore', cc: 'SG', lat: 1.2834, lng: 103.8607, date: '2025-06-25', title: 'Rooftop at night', notes: 'The whole bay lights up at 8pm sharp.', tags: ['skyline', 'bucket-list'], trip: 'trp_seed_east' },
]

async function clear() {
  await db.delete(schema.visits).where(eq(schema.visits.source, 'seed'))
  for (const trip of TRIPS) {
    await db.delete(schema.trips).where(eq(schema.trips.id, trip.id))
  }
  await db.run(`
    DELETE FROM places
    WHERE id NOT IN (SELECT DISTINCT place_id FROM visits)
      AND id NOT IN (SELECT DISTINCT place_id FROM wishlist)
  `)
  console.log('🧹 Removed all seed data.')
}

async function seed() {
  for (const trip of TRIPS) {
    await db
      .insert(schema.trips)
      .values({ ...trip, notes: null })
      .onConflictDoNothing()
  }

  for (const [i, e] of ENTRIES.entries()) {
    const placeId = `plc_seed_${String(i).padStart(2, '0')}`
    await db
      .insert(schema.places)
      .values({
        id: placeId,
        name: e.place,
        kind: 'spot',
        lat: e.lat,
        lng: e.lng,
        countryCode: e.cc,
        countryName: e.country,
        cityName: e.city,
      })
      .onConflictDoNothing()

    await db
      .insert(schema.visits)
      .values({
        id: `vst_seed_${String(i).padStart(2, '0')}`,
        placeId,
        tripId: e.trip,
        visitedOn: e.date,
        precision: 'day',
        title: e.title,
        notes: e.notes,
        tags: e.tags,
        source: 'seed',
      })
      .onConflictDoNothing()
  }

  console.log(`🌍 Seeded ${ENTRIES.length} places across ${TRIPS.length} trips.`)
  console.log('   Photos resolve lazily the first time you open each place.')
  console.log('   Remove it all later with: npm run db:seed -- --clear')
}

if (process.argv.includes('--clear')) {
  await clear()
} else {
  await seed()
}

client.close()

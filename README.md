# 🌍 myWorldDiary

A private, lifelong travel diary rendered as an interactive 3D globe.

Zoom out and you see the countries you have been to. Pinch in and they resolve into
cities, then into the exact places — each with the date you were there, a photo and
your notes. Animated arcs connect everywhere you have been in chronological order,
and a timeline scrubber replays your life year by year.

Built to run entirely on free tiers, with **no service that requires a credit card**.

---

## Contents

1. [What it does](#what-it-does)
2. [Setup](#setup) — the part you need
3. [Environment variables](#environment-variables)
4. [Deploying to Netlify](#deploying-to-netlify)
5. [Testing on your phone](#testing-on-your-phone)
6. [Importing from Google Takeout](#importing-from-google-takeout)
7. [Backup and restore](#backup-and-restore)
8. [Why these services](#why-these-services)
9. [Security notes](#security-notes)
10. [Troubleshooting](#troubleshooting)
11. [Project layout](#project-layout)

---

## What it does

| | |
|---|---|
| 🌐 **Globe** | A real 3D globe with atmosphere that slowly rotates when idle |
| 🔍 **Three zoom tiers** | Countries → cities → exact places, cross-fading as you pinch |
| 📍 **Add places** | Search by name, or long-press the map to drop a pin |
| 🗓️ **Fuzzy dates** | Record an exact day, just a month, or only a year — for memories that have faded |
| ⤳ **Journey lines** | Great-circle arcs joining your visits in order, animated along their path |
| ⏳ **Timeline** | Drag or press play to watch your travels appear year by year |
| 🛂 **Passport** | Countries, cities, kilometres travelled, % of the world, flags collected, "on this day" |
| 📷 **Photos** | Found automatically from Wikimedia, or paste your own link. No image files are ever stored |
| 📥 **Takeout import** | Backfill years of travel from your Google Photos location metadata |
| 📱 **Mobile-first** | Built and tested for iPhone Safari; installs to the home screen and opens instantly |
| 🔒 **Private** | The whole thing sits behind one passcode, reads included |

---

## Setup

**Prerequisites:** [Node.js](https://nodejs.org) 20 or newer, and a free
[Turso](https://turso.tech) account.

### 1. Get the code

```bash
git clone <your-repo-url> myWorldDiary
cd myWorldDiary
npm install
```

### 2. Create the database

Turso is SQLite in the cloud. Its free plan **never sleeps** — unlike Supabase, which
pauses a project after 7 days of inactivity.

Install the CLI:

```bash
# macOS / Linux
curl -sSfL https://get.tur.so/install.sh | bash
```

Then create the database:

```bash
turso auth signup          # opens a browser; use GitHub or email
turso db create myworlddiary
```

Now get the two values you need:

```bash
turso db show myworlddiary --url        # → libsql://myworlddiary-you.turso.io
turso db tokens create myworlddiary     # → a long eyJ... token
```

Keep both to hand for the next step.

### 3. Configure your environment

```bash
cp .env.example .env
```

Open `.env` and fill in all four values:

```ini
TURSO_DATABASE_URL=libsql://myworlddiary-you.turso.io   # from `turso db show`
TURSO_AUTH_TOKEN=eyJhbGciOi...                          # from `turso db tokens create`
ADMIN_PASSCODE=pick-something-long-only-you-know
SESSION_SECRET=paste-the-output-of-the-command-below
```

Generate a strong session secret:

```bash
openssl rand -base64 48
```

> `.env` is gitignored and must never be committed. `ADMIN_PASSCODE` is the single
> password that unlocks the whole app — treat it like one.

### 4. Create the tables

```bash
npm run db:migrate
```

### 5. Add sample data (optional but recommended)

So the globe is not empty the first time you open it:

```bash
npm run db:seed
```

Remove it later with `npm run db:seed -- --clear`.

### 6. Run it

```bash
npm run dev
```

Open <http://localhost:8888> and enter your `ADMIN_PASSCODE`.

> `npm run dev` runs **Netlify Dev**, which serves the React app and the API functions
> together on one origin — that is port **8888**, not Vite's 5173. Opening 5173
> directly gives you the UI with no working API.

---

## Environment variables

| Variable | Required | What it is |
|---|---|---|
| `TURSO_DATABASE_URL` | ✅ | `turso db show <name> --url` |
| `TURSO_AUTH_TOKEN` | ✅ | `turso db tokens create <name>` |
| `ADMIN_PASSCODE` | ✅ | The passcode that unlocks the app. No username |
| `SESSION_SECRET` | ✅ | Signs the login cookie. `openssl rand -base64 48` |
| `SESSION_TTL_DAYS` | — | How long a login lasts. Default `30` |

**None of these may ever be renamed with a `VITE_` prefix.** Vite inlines every
`VITE_*` variable into the browser bundle as a plain string, where anyone can read it
with View Source. There is an automated build guard for exactly this — see
[Security notes](#security-notes).

---

## Deploying to Netlify

### 1. Push to GitHub

```bash
git add .
git commit -m "Initial commit"
git push
```

### 2. Create the site

1. Go to [app.netlify.com](https://app.netlify.com) → **Add new site** → **Import an existing project**
2. Pick your repository.
3. Netlify reads `netlify.toml`, so the build settings should already be correct:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
   - **Functions directory:** `netlify/functions`
4. **Do not deploy yet** — add the environment variables first, or the build will fail.

### 3. Add the environment variables

In your new site: **Site configuration → Environment variables → Add a variable**.

Add all four from your `.env`:

| Key | Value |
|---|---|
| `TURSO_DATABASE_URL` | `libsql://…` |
| `TURSO_AUTH_TOKEN` | `eyJ…` |
| `ADMIN_PASSCODE` | your passcode |
| `SESSION_SECRET` | your generated secret |

Set the scope to **All scopes / All deploy contexts** so functions can read them.

### 4. Deploy

**Deploys → Trigger deploy → Deploy site.** When it finishes, open the URL, enter your
passcode, and your globe is live.

Migrations run from your machine, not from the build — after any schema change, run
`npm run db:migrate` locally against the same Turso database.

---

## Testing on your phone

The app is built mobile-first for **iPhone Safari**, so test it there early and often.

### Over your Wi-Fi

The dev server already binds to all interfaces. Find your Mac's IP:

```bash
ipconfig getifaddr en0
```

Then on your phone, with both devices on the same Wi-Fi, open:

```
http://<that-ip>:8888
```

### Add to Home Screen

In Safari, tap **Share → Add to Home Screen**. It launches fullscreen with no browser
chrome and opens instantly, because the app shell and your last-loaded diary are cached
on the device.

With no signal you can still open the app and read your places, dates and notes — but
the basemap itself needs a connection. Map tiles are deliberately not cached: routing
them through the service worker made MapLibre stop requesting detail past zoom 4, so
pinching into a city showed a blank landmass. A working map beat offline tiles.

### Debugging with Safari Web Inspector

The frame-rate and WebGL checks need a real device — the Simulator will not show them.

1. **iPhone:** Settings → Apps → Safari → Advanced → **Web Inspector** on
2. **Mac:** Safari → Settings → Advanced → **Show features for web developers** on
3. Connect by USB, then on your Mac: **Develop → [your iPhone] → the page**

### What to check on the phone

- Pinch, rotate and tilt move the **map**, never the page
- No pull-to-refresh when you pan downward
- The timeline and the ✚ button sit above the home indicator
- No layout jump when the Safari URL bar collapses
- The globe stays smooth while panning
- Background the app for a minute, return — the map is still there, not a grey rectangle
- Pinch all the way into a city and confirm streets and buildings appear (this is the
  check that catches a broken tile pipeline — see the service worker note above)

---

## Importing from Google Takeout

**Passport → Your data → Import from Google Takeout.**

### Why Takeout and not the Google Photos API

The obvious idea — connect Google Photos, find every photo with GPS data, place it on
the map — is not possible. Three separate blockers, all deliberate on Google's side:

1. The `photoslibrary.readonly` scope was **removed on 31 March 2025**. Apps can only
   see photos they uploaded themselves; requests against your existing library return
   `403 PERMISSION_DENIED`.
2. The replacement **Picker API** requires you to hand-pick photos every session, and
   the URLs it returns **expire after about 60 minutes** — so they cannot be stored.
3. Google **deliberately withholds GPS coordinates** through the Photos API for privacy.

Google Takeout is the one export that still contains both where and when. Every photo
ships with a `.json` sidecar:

```json
{
  "photoTakenTime": { "timestamp": "1705125330" },
  "geoData": { "latitude": 28.6271, "longitude": 77.2166 }
}
```

Reading those gives your whole history in a single pass — better than a photo picker
would have managed.

*(Google Maps / Places photos are ruled out for a different reason: since March 2025
that API requires a Cloud billing account with a real card before it serves anything.)*

### How to do it

1. Go to [takeout.google.com](https://takeout.google.com), **Deselect all**, then select
   **Google Photos** only. Export it.
2. Unzip the download when it arrives.
3. In the app: **Passport → Import from Google Takeout**, and select the `.json` files.
4. The importer groups photos into candidate visits by day and location, looks up a
   place name for each, and shows you the list.
5. **Review it.** Rename, deselect, discard. Nothing is written until you press Import.

Only the sidecars are read — your actual image files are never opened or uploaded.
Everything imported is tagged `takeout`, so **Undo this import** removes all of it
cleanly.

---

## Backup and restore

Your travel history should never be trapped in a hosted database.

**Passport → Your data:**

- **Backup (.json)** — the complete diary. Restore it by POSTing the file back:
  ```bash
  curl -X POST https://your-site.netlify.app/api/import \
    -H "Content-Type: application/json" \
    -b "mwd_session=<your cookie>" \
    --data @myworlddiary-2026-08-10.json
  ```
  Restoring merges rather than duplicating, so running it twice is harmless.
- **Export (.geojson)** — opens in QGIS, Google Earth, or any mapping tool.

---

## Why these services

| Need | Chosen | Why |
|---|---|---|
| Database | **Turso** | Free plan explicitly **never sleeps** — the specific reason Supabase was ruled out. 5GB, 500M row reads/month. Speaks HTTP, so no connection pooling problems in serverless |
| Map engine | **MapLibre GL JS v5** | Native globe projection. One library gives both the 3D globe and the zoomed street map |
| Map tiles | **OpenFreeMap** | Genuinely free OpenStreetMap vector tiles: no API key, no registration, no request cap |
| Geocoding | **Photon** + Nominatim | Free, key-less place search and reverse geocoding |
| Photos | **Wikimedia Commons** | Free, key-less, and strong on landmarks. Only URLs are stored, never image bytes |
| Hosting | **Netlify** | Static site plus serverless functions on one origin |

Total cost: **nothing**, and no service here can ask you for a card.

### Photos, in detail

The app stores an image *URL* (about 100 bytes), never the image itself — so photos
cost effectively no storage and can never produce a hosting bill. Four tiers, tried in
order and then cached on the place forever:

1. **Your own URL** — paste any link in the add/edit form. Always wins.
2. **Local files** — drop favourites in `public/photos/` and reference them as
   `/photos/name.jpg`. Netlify serves them free. Good for a few hundred highlights.
3. **Wikimedia Commons** — photos geotagged within ~1km of the coordinates.
4. **Map crop** — so a place is never a blank card.

---

## Security notes

The diary is private, and the design takes that seriously.

- **Everything is behind the passcode, including reads.** An unauthenticated
  `GET /api/atlas` returns 401 and leaks nothing.
- **The session cookie is HttpOnly, Secure and SameSite=Strict** — unreadable from
  JavaScript, and never sent cross-site, which removes CSRF as a concern.
- **Login is rate limited** with an exponential lockout, and the passcode is compared
  in constant time so response timing cannot reveal it character by character. The
  counters live in Turso, not in memory — a serverless process is recycled too often
  for an in-memory counter to be worth anything.
- **The browser never talks to a third party.** Geocoding and photo lookups are made by
  the server. If those were called from the page, a scraper could burn through the
  upstream services' per-IP allowance and get your deployment blocked.
- **No secret can reach the bundle.** `npm run build` runs
  `scripts/check-bundle-secrets.mjs`, which scans `dist/` for the value of every secret
  plus common key patterns, and **fails the build** if it finds one. Verify it yourself:

  ```bash
  npm run build
  grep -r "$(grep TURSO_AUTH_TOKEN .env | cut -d= -f2)" dist/   # must find nothing
  ```

- **A Content-Security-Policy** restricts `connect-src` to this site and the tile host,
  so a compromised dependency has nowhere to send your data.

One honest limitation: on any static host the JavaScript bundle is publicly
downloadable, and that cannot be changed. What matters is that the bundle contains
**no data and no secrets** — your places, dates and notes only ever arrive through the
gated API.

---

## Troubleshooting

**The globe is blank / grey**
Check the browser console. A `403` from `tiles.openfreemap.org` usually means no network.
Also confirm your device supports WebGL2 — the globe projection requires it.

**Everything returns 401**
Your session expired, or `SESSION_SECRET` changed (which invalidates all cookies).
Just enter the passcode again.

**`Missing required environment variable …`**
`.env` is missing a value locally, or it was not added in Netlify. Note that Netlify
env var changes **only take effect on the next deploy** — trigger one.

**`npm run db:migrate` fails**
Check `TURSO_DATABASE_URL` starts with `libsql://` and the token has not expired
(`turso db tokens create myworlddiary` issues a fresh one).

**The API 404s locally**
You are probably on port 5173. Use **8888** — only Netlify Dev serves the functions.

**Photos are not appearing**
The first open of a place calls Wikimedia and caches the result. If nothing is found
after all four tiers, you get a map crop. Use **Find one** in the edit form to retry,
or paste your own URL.

**The build fails with `SECRET LEAK`**
Working as intended. Something in `src/` referenced a secret — most likely a variable
renamed to `VITE_*`. Move it back behind the API.

---

## Project layout

```
src/
  components/   MapGlobe, BottomSheet, PlacePanel, PlaceForm,
                TimelineScrubber, PasscodeGate, ImportReview
  lib/          atlas (GeoJSON + tier aggregation)  geo (haversine, great-circle)
                layers (MapLibre specs)  viewport (iOS gestures, DPR)
                api  takeout  pwa
  routes/       Globe  Passport
  hooks/        useAtlas  useIsDesktop

netlify/
  functions/    atlas auth visits trips geocode photo export import import-takeout
  lib/          db auth http env places photos geocode rateLimit validate ids
                (server-only — never imported from src/)

db/             schema.ts  migrations/  migrate.ts  seed.ts
scripts/        check-bundle-secrets.mjs  generate-icons.mjs
public/         icons, manifest, service worker, and your own photos/
```

### Commands

| Command | What it does |
|---|---|
| `npm run dev` | App + API together on :8888 |
| `npm run build` | Type-check, build, and run the secret-leak guard |
| `npm run typecheck` | Types only |
| `npm run db:generate` | Create a migration after editing `db/schema.ts` |
| `npm run db:migrate` | Apply migrations to Turso |
| `npm run db:studio` | Browse your data in a GUI |
| `npm run db:seed` | Add sample places (`-- --clear` to remove) |

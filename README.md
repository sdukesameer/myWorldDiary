# 🌍 myWorldDiary

A private, lifelong travel diary rendered as an interactive 3D globe.

Zoom out and you see the countries you have been to. Pinch in and they resolve into
cities, then into the exact places — each with the date you were there, a photo and
your notes. Elliptical arcs connect everywhere you have been in chronological order,
and a timeline scrubber replays your life year by year.

Built to run entirely on free tiers, with **no service that requires a credit card**.

---

## Contents

1. [What it does](#what-it-does)
2. [Setup](#setup) — the part you need
3. [Environment variables](#environment-variables)
4. [Deploying to Netlify](#deploying-to-netlify)
   - [Notifications](#notifications)
5. [Testing on your phone](#testing-on-your-phone)
6. [Importing a spreadsheet](#importing-a-spreadsheet)
7. [Importing from Google Takeout](#importing-from-google-takeout)
8. [Backup and restore](#backup-and-restore)
9. [Why these services](#why-these-services)
10. [Sharing it read-only](#sharing-it-read-only)
11. [Security notes](#security-notes)
12. [Troubleshooting](#troubleshooting)
13. [Project layout](#project-layout)

---

## What it does

| | |
|---|---|
| 🌐 **Globe** | A real 3D globe with atmosphere that slowly rotates when idle |
| 🔍 **Three zoom tiers** | Countries → cities → exact places, cross-fading as you pinch |
| 📍 **Add places** | Search by name, or long-press the map to drop a pin |
| 🗓️ **Fuzzy dates** | Record an exact day, just a month, or only a year — for memories that have faded |
| ✈️ **Journey lines** | Elliptical flight-path arcs joining your visits in order |
| 🎨 **A colour per trip** | Four validated hues on the *markers* — the measured maximum where every pair stays distinct for a colourblind reader; zoom in and each day separates. Lines stay one colour so they never tangle |
| ⏳ **Timeline** | Drag or press play to watch your travels appear year by year, or pick one year to see only that |
| 🌗 **Light & dark** | One button cycles device / light / dark, and the basemap changes with it |
| 🧳 **Trips** | Ten places on one journey group under a single trip, created from the add form |
| 🔖 **Wishlist** | Pin somewhere you want to go; one tap turns it into a memory once you have been |
| 🖼️ **Page by page** | The passport as a photo album — one place per page, prev/next, by year or by trip |
| 🗂️ **Spreadsheet import** | A CSV of names and dates; coordinates looked up and every row reviewed first |
| 🔎 **Search** | One box for your own places *and* somewhere new — `⌘K` or `/`, Enter to open |
| 🏷️ **Show only** | Just countries, just cities, one city such as Goa with every place you went there, or a tag like `#beach` — the pins, the arcs and the timeline all narrow with it |
| ☑️ **Bulk edit** | An entries page: filter, tick, and retag, redate, regroup or delete the lot in one go |
| 🔗 **Duplicate finder** | The same doorway recorded twice, found and merged — nothing merges without your say |
| 🧭 **Tap a line** | Highlights that leg and names both ends, so you can jump to either |
| 🗺️ **Tap a flag** | Every city in that country as photo tiles; tap a continent for what is still unvisited |
| 🤖 **Automatic tags** | `historic`, `garden`, `railway` — read from what OpenStreetMap already knows. Free, no API key |
| 📖 **Journal** | The home feed: your memories newest first with photos and notes, "around this day" in past years, trips and wishlist — searchable by word, tag or year |
| 🔔 **Real notifications** | "On this day", monthly memories and a wishlist nudge, sent to your phone at the hour you choose — even with the app closed. Per device, with a discreet lock-screen mode. Free Web Push, no app store |
| 📲 **Install as an app** | One tap on Android/desktop, guided on iPhone. Opens full screen, long-press the icon for shortcuts (Add, Search, Passport), and share a place from Google or Apple Maps straight into Add |
| 🧭 **One navigation** | A bottom tab bar on phones with Add in the middle; a labelled rail on tablets and desktops |
| 📅 **Year in review** | One page per year: its arcs over a real map, countries first visited, busiest month |
| 🏡 **Named pins** | Mark home, the office, a favourite — with your own label and icon, always shown |
| 📏 **Distance from home** | Every trip measured from where you live, not from wherever you happened to be last |
| ↩️ **Undoable deletes** | Deleting an entry hides it and offers Undo for five seconds instead of asking first |
| 🛂 **Passport** | Countries, cities, kilometres travelled, % of the world, flags collected, "on this day" |
| 🖃 **Stamps** | An ink passport stamp for every country and city, dated with your first visit and coloured by continent. Nearby places share one: ten stops across Goa are a single Goa stamp. Flick through them by year. The city your home pin is in is left out. Share one, or a whole page, as a picture (share sheet on phones, PNG download elsewhere) |
| 📷 **Your own photos** | Upload the picture you actually took — held in Netlify Blobs, free, no card. Or let Wikimedia find one, or paste a link |
| 📥 **Takeout import** | Backfill years of travel from your Google Photos location metadata |
| 📱 **Mobile-first** | Built and tested for iPhone Safari; installs to the home screen and opens instantly |
| 🔒 **Private** | The whole thing sits behind one passcode, reads included |
| 👀 **Or shareable** | Set `PUBLIC_READ=true` and anyone can look but nobody can touch — see [Sharing](#sharing-it-read-only) |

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
> together on one origin — port **8888**. Vite also prints **5173**; that port now
> forwards `/api` to 8888 (see `server.proxy` in `vite.config.ts`), so either URL works
> as long as `npm run dev` is the command you started.
>
> What does *not* work is `npm run dev:vite` on its own: Vite has no Netlify Functions,
> so `/api/login` has nothing to answer it and the passcode screen will tell you the
> login endpoint is missing.

---

## Environment variables

| Variable | Required | What it is |
|---|---|---|
| `TURSO_DATABASE_URL` | ✅ | `turso db show <name> --url` |
| `TURSO_AUTH_TOKEN` | ✅ | `turso db tokens create <name>` |
| `ADMIN_PASSCODE` | ✅ | The passcode that unlocks the app. No username |
| `SESSION_SECRET` | ✅ | Signs the login cookie. `openssl rand -base64 48` |
| `SESSION_TTL_DAYS` | — | How long a login lasts. Default `30` |
| `PUBLIC_READ` | — | `true` lets anyone read the diary without the passcode. Default off — see [Sharing](#sharing-it-read-only) |
| `VAPID_PUBLIC_KEY` | — | Turns on notifications. Generate the pair once with `npm run vapid` — see [Notifications](#notifications) |
| `VAPID_PRIVATE_KEY` | — | The private half. Secret; never prefix with `VITE_` (the build guard checks) |
| `VAPID_SUBJECT` | — | `mailto:you@…` or your site URL, given to the push services as a contact. Defaults to the site URL |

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

## Notifications

Reminders that arrive while the app is closed — "On this day", a monthly look back,
and a wishlist nudge — use standard Web Push. It is free and needs no app store:
the browser vendors run the delivery services.

1. Generate a key pair **once** (a new pair orphans every subscribed device):
   ```bash
   npm run vapid
   ```
2. Add both lines to Netlify's environment variables (and your `.env` for local dev).
3. Apply the new table: `npm run db:migrate` (adds `push_subscriptions`).
4. Redeploy. `push-daily` is a Netlify **scheduled function** and runs hourly by itself.
5. In the app: **Settings → Reminders**, switch it on, and tap **Send a test**.

Each device chooses its own hour and reminders; the server sends at that hour in the
device's own time zone, at most once a day. **iPhone/iPad** only allow notifications
for apps added to the Home Screen (iOS 16.4+) — Settings shows how. Locking the diary
on a device also turns that device's notifications off, because they carry your
places. The app icon counts unread notifications where the device supports it, and
opening the app clears the count. Without VAPID keys the switch falls back to a reminder shown when you open
the app.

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
- The timeline and the add (+) button sit above the home indicator
- No layout jump when the Safari URL bar collapses
- The globe stays smooth while panning
- Background the app for a minute, return — the map is still there, not a grey rectangle
- Pinch all the way into a city and confirm streets and buildings appear (this is the
  check that catches a broken tile pipeline — see the service worker note above)

---

## Importing a spreadsheet

**Passport → the spreadsheet icon in the header** (or Settings → Your data → Import a
spreadsheet).

The fastest way to get a lifetime of travel in at once: a CSV where each row is one
visit. Coordinates are looked up for you, and nothing is written until you have seen
what the geocoder made of every row.

### The columns

Only **Place** and **Date** are required. Header names are matched loosely, so `Name`,
`Location` or `Destination` all work for the first one.

| Column | Required | Notes |
|---|---|---|
| `Place` | yes | Also accepts `Name`, `Location`, `Destination`, `Spot` |
| `Date` | yes | Or separate `Year` / `Month` / `Day` columns |
| `City`, `Country` | no | Sent with the lookup, which disambiguates it — "Victoria" is a dozen places, "Victoria, Seychelles" is one |
| `Lat`, `Lng` | no | Supply both and that row skips the lookup entirely |
| `Title`, `Notes` | no | The memory itself |
| `Rating` | no | 1–5 |
| `Tags` | no | Comma, semicolon or pipe separated inside the cell |

Commas, quotes and newlines inside quoted cells are handled, as are semicolon- and
tab-separated files (European Excel) and a UTF-8 BOM.

### Dates can be as vague as the memory

The precision is taken from how much you wrote, matching the fuzzy dates the app
already stores:

| You write | Stored as |
|---|---|
| `13/01/2026`, `2026-01-13`, `13 Jan 2026` | that exact day |
| `Mar 2019`, `03/2019`, `2019-03` | that month |
| `1998` | that year |

Slashed dates are read **day-first** (`03/04/2019` is the 3rd of April). Every row is
shown back to you with the date written out in full, so an ambiguous one is visible
and correctable before it is saved.

### The review screen

Each row gets a verdict:

- **green** — a place was found and the date parsed; it will be imported
- **amber** — something is missing. Edit the name or date in place, pick a different
  candidate from the dropdown when the geocoder was unsure, press **Look it up again**,
  or press **×** to drop the row

Then **Import N places** writes them, and reports pass or fail for every row
individually — one bad row does not cost you the other four hundred.

> Lookups are paced to about 109 a minute to stay inside the free geocoder's limits, and
> repeated place names are looked up once. A few hundred rows takes a couple of minutes;
> leave the dialog open.

Everything written this way is tagged `source: 'csv'`, so **Undo a previous CSV import**
removes all of it and nothing you typed by hand.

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
| City list for stamps | **GeoNames** | Bundled, so grouping needs no lookups. City data © [GeoNames](https://www.geonames.org), CC BY 4.0 |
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

## Sharing it read-only

By default nobody sees anything without the passcode. If you would rather show the
diary off, set one variable in Netlify:

```ini
PUBLIC_READ = true
```

Then redeploy. A visitor now lands straight on the globe — every place, date, note,
photo and tag, the passport, the year pages, all of it. What they **cannot** do is
change any of it:

| | Visitor | You |
|---|---|---|
| Read the diary | ✅ | ✅ |
| Search your own places | ✅ | ✅ |
| Look up somewhere new (geocoder) | ❌ | ✅ |
| Add, edit or delete anything | ❌ | ✅ |
| Turn on notifications | ❌ | ✅ |
| Fetch photos, import, export, back up | ❌ | ✅ |

The write buttons stay visible but greyed, and tapping one explains why rather than
failing silently. This is enforced on the **server**, not by hiding buttons: only
`GET /api/atlas` relaxes its gate, and every one of the other eleven endpoints still
answers `401` without a valid session cookie.

### Getting back in

Tap the 🔑 (the centre of the tab bar on a phone, the bottom of the rail on a computer) and enter your passcode. Three wrong tries locks
that IP for 15 minutes, and each further three doubles the wait — 30 minutes, an
hour, two — up to a day. The counter is in the database, so it survives restarts and
cannot be shaken off by reloading.

To go private again, delete the variable (or set it to `false`) and redeploy.

---

## Security notes

The diary is private, and the design takes that seriously.

- **Notifications cannot be aimed elsewhere.** The server only ever sends to the four
  browser push services (Google, Mozilla, Microsoft, Apple) over HTTPS on 443, never
  follows a redirect, and payloads are end-to-end encrypted to the device. Subscribing
  needs the passcode session, is rate limited, and is capped at 25 devices. A
  notification can only open a page on this site.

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

**The passcode works on Netlify but not locally**
Almost always the API, not the passcode. Only `netlify dev` serves the functions, so
`npm run dev:vite` alone leaves `POST /api/login` unanswered. The passcode screen now
names the cause instead of blaming the passcode:

| What it says | What it means |
|---|---|
| _That passcode is not right._ | The server compared it and it did not match |
| _The login endpoint is missing (404)…_ | Functions are not running — use `npm run dev` |
| _The server could not check it: Missing required environment variable…_ | `.env` is not being read |
| _Could not reach the server…_ | Nothing is listening, or you are offline |

Note that the login rate limit lives in the database, which local and deployed share.
Five wrong guesses locally will lock out the *local* IP bucket (`unknown`) with an
escalating delay; the message says so explicitly, and Netlify is unaffected.

**The API 404s locally**
Start it with `npm run dev`. Both 8888 and 5173 work then; 5173 alone does not.

**Photos are not appearing**
The first open of a place calls Wikimedia and caches the result. If nothing is found
after all four tiers, you get a map crop. Use **Find one** in the edit form to retry,
or paste your own URL.

**The build fails with `SECRET LEAK`**
Working as intended. Something in `src/` referenced a secret — most likely a variable
renamed to `VITE_*`. Move it back behind the API.

---

## Project layout

Decisions, rules and open items for the next session, human or AI: [HANDOFF.md](HANDOFF.md).

```
src/
  components/   MapGlobe, BottomSheet, PlacePanel, PlaceForm, TimelineScrubber,
                PasscodeGate, LoginDialog, ImportReview, BulkImport,
                PassportPages, PlaceSearch, Settings, ShowFilter, ThemeToggle,
                Toast, icons
  lib/          atlas (GeoJSON + tier aggregation)  geo (haversine, bowed arcs)
                duplicates (near-identical place detection)
                layers (MapLibre specs, per theme)  viewport (iOS gestures, DPR)
                csv (parser + fuzzy dates)  grouping (20-day trips + palette)
                osmTags (auto-tagging)  access (read-only mode)  continents
                search  tags  trips  theme  notify  api  takeout  pwa
  routes/       Globe  Passport  Entries  YearReview
  hooks/        useAtlas  useIsDesktop  useTheme

netlify/
  functions/    atlas auth visits trips wishlist pins places/merge geocode
                photo photo/upload photo/file export
                import import-takeout import-bulk
  lib/          db auth http env places photos photoStore geocode rateLimit validate ids
                (server-only — never imported from src/)

src/lib/__tests__/  the unit suite (geo, csv, grouping, atlas, osmTags, duplicates)

db/             schema.ts  migrations/  migrate.ts  seed.ts
scripts/        check-bundle-secrets.mjs  check-csp.mjs  generate-icons.mjs
public/         icons, favicon.ico, manifest, service worker, _headers
                (the production CSP), and your own photos/
```

### Retuning every form field at once

Every input, textarea and select wears one class, `.field`, defined in
`src/index.css`. Four custom properties are its knobs — override them on `:root`
and the whole app follows:

```css
:root {
  --field-radius: 0.75rem;
  --field-padding: 0.75rem 0.875rem;
  --field-bg: color-mix(in oklab, var(--color-void) 50%, transparent);
  --field-border: var(--color-line);
}
```

`.field-sm` is the compact variant used by the dense CSV review rows, and
`.field-warn` is the amber state for a value the app could not parse. The 16px
minimum font size is deliberate: anything smaller makes iOS Safari zoom the page
on focus, which leaves the map at the wrong scale.

### A note on the CSP

`public/_headers` holds the only Content-Security-Policy. Don't add one to
`netlify.toml`: Netlify takes a header set in both places from there, so it would
replace this one. `npm run build` runs `scripts/check-csp.mjs`, which fails if that
happens or if the strict policy is missing from `dist/`.

`netlify dev` applies the policy too once you have a local build. It allows no inline
scripts, so `vite.config.ts` serves the one React Fast Refresh adds as a file.

### Commands

| Command | What it does |
|---|---|
| `npm run dev` | App + API together on :8888 |
| `npm test` | The unit suite — 135 tests over the pure logic |
| `npm run build` | Tests, type-check, build, and the secret-leak and CSP guards |
| `npm run typecheck` | Types only |
| `npm run db:generate` | Create a migration after editing `db/schema.ts` |
| `npm run db:migrate` | Apply migrations to Turso |
| `npm run db:studio` | Browse your data in a GUI |
| `npm run db:seed` | Add sample places (`-- --clear` to remove) |

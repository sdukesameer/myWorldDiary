# myWorldDiary: handoff

For any AI coding session, on any device. Last updated 2026-12-30.

Read this first. It holds what the code does not say: decisions, rules and what is still open. [README.md](README.md) covers features, setup, environment variables and deployment. Where this file and the code differ, check the code and correct this file.

## Where things stand, 2026-12-28

| | |
|---|---|
| **Live** | https://myworlddiary.netlify.app. Every push to `master` deploys it |
| **Branch** | `master`, not `main` |
| **State** | Everything asked for is built and live, up to the commit "Make the place sheet follow the finger". No work is half done |
| **Checks** | Lint and types clean, 253 tests pass |

**Not tested yet.** These need the owner's passcode or phone:

- Add an entry with a photo on the live site, then edit it.
- Upload and remove a photo, and merge two places that both have uploads.
- Restore a backup on the live site.
- See the unread number on an installed app after a real reminder.

## Start on a new device

1. Clone the repo and use Node 22, as Netlify does. Run `npm ci`.
2. Copy `.env.example` to `.env`. The owner fills in the values. Never read, print or commit `.env`.
3. For development, use a local database: `TURSO_DATABASE_URL=file:local.db`, then `npm run db:migrate` and `npm run db:seed` (11 sample places). Git ignores `*.db`. Seeding or migrating the live database needs the owner's yes.
4. Run `npm run dev` and open port 8888. If another project has that port, use `npx netlify dev --port 8899`. The first answer can take half a minute. `--offline` skips the Netlify account.
5. Push with the GitHub account that owns the repo. A 403 on push means another account is active: check `gh auth status`.

## Rules that must not be broken

1. **Commit, push and deploy only when the owner asks.** A push to `master` is a release.
2. **Ask before any write to the live database or photo store.** There is one diary and no staging copy.
3. **This repo is public.** No diary content, home location, names, tokens or passcodes in code, tests, commits or this file. Do not describe a security hole in a commit, issue or pull request.
4. **Keep `@libsql/client`.** Do not move to the `@tursodatabase` packages unless the owner asks.
5. **An uploaded photo has no other copy.** Backups hold its address, not the picture. Never delete or replace one without the owner's clear action.
6. **Never prefix a secret with `VITE_`.** That puts it in the browser bundle.
7. **Set the content policy only in `public/_headers`.** Netlify prefers `netlify.toml` when both set it. `scripts/check-csp.mjs` fails the build if that happens.
8. **A bug fix gets a test that fails without it.** ESLint stays at zero.

## Decisions made

### Cities and stamps

Code: `src/lib/cityGroups.ts`, `src/lib/stamps.ts`.

| Decision | Why |
|---|---|
| Group places by distance to real cities, not by the geocoder's city name | The geocoder returns wards, suburbs and local-script names. The list had 63 "cities" where a person would count about 21 |
| Within 40 km of a listed city, a place belongs to it. Up to 100 km, only if the diary also has a place in that city | A city that was only passed nearby must not get a stamp |
| Places near no listed city group within 50 km of each other | Small towns still get one stamp, not several |
| Goa, Bali, Digha and others are named destinations with their own radius | People name the region, not the town. Add more in `DESTINATIONS` |
| Trips are not used for grouping | One trip can cover several cities |
| The city list is bundled (`src/lib/hubs.data.ts`, from GeoNames) | No lookups, and no places sent anywhere. Rebuild it with `scripts/generate-hubs.mjs`. Its 40 km limit must match `CORE_KM` |
| Stamps, globe, Journal and Passport all use this grouping | The counts must agree. Saved places are never changed by it |
| The home city gets no stamp, and only a pin marked as home counts | A guessed home could hide a real trip. The other screens still count it, so Stamps can show one city fewer |
| Year buttons show only years with travel, latest first | The owner asked for this. A year spent only at home has no button |

Left as they are on purpose: Ras Al Khaimah has its own stamp, Konark goes under Bhubaneswar, and Menjangan is separate from Bali.

### Photos

Code: `netlify/lib/places.ts`, `netlify/lib/photoStore.ts`, `netlify/functions/photo*.ts`, `src/components/PlaceForm.tsx`.

`places.photo_source` says where a photo came from:

| Value | Meaning |
|---|---|
| `upload` | The owner's own picture, in Netlify Blobs |
| `manual` | A link the owner pasted. **Older rows also have automatic photos stored as `manual`** |
| `wikimedia`, `staticmap` | Found automatically. `staticmap` is a plain map tile, the last resort |
| `none` | The owner removed the photo. Do not look one up unless asked |
| `null` | Not looked up yet |

What happens to a saved photo:

| Action | Rule |
|---|---|
| Saving an entry | An automatic photo only fills a gap. The form sends `photoAuto` for these |
| "Find one", place picked again from search | Replaces a found photo, never an upload or a pasted link. A `manual` link to Wikimedia or an OpenStreetMap tile counts as found. A map tile only fills a gap. The form sends `photoAsked` |
| "Find one", existing entry opened | Keeps every `manual` photo, older automatic ones included. To change one, paste a link |
| Merging two places | The kept place's upload or link wins, then the other place's upload or link, then whatever the kept place has. If an upload would be deleted, the server answers 409 `photo_would_be_deleted` and moves nothing until the app sends `deletePhoto` |
| Deleting a place | Its uploaded file goes too, once no other place shows it |
| Restoring a backup | Each upload is checked with a strong read, 2 seconds each and about 12 seconds in all. A missing file clears the photo. One that could not be checked is kept |

These rules affect each other. Several fixes here broke a neighbouring rule. **Before changing one, go through both tables and test every source, including old `manual` rows.** The tests are in `netlify/lib/__tests__/database.test.ts`.

### Notifications

Code: `public/sw.js`, `netlify/functions/push-daily.ts`.

- The app icon shows the number of unread notifications, not of memories. Opening the app clears it.
- The count is kept in a cache named `unread`, outside the versioned caches, so an app update does not lose it.
- A notification that arrives while the app is on screen is not counted.
- Chrome on Android does not let a web app set the number. The launcher shows its own dot or count.

### Look and layout

- Product: a private diary on a globe. Character: personal, inked, quiet.
- One sky-blue accent, solid. No gradients, glows, color washes, floating motion or emoji as icons. Flags stay, because they mean something.
- Fraunces for headings, Inter for the rest. Labels in sentence case.
- The dashed route line is for journeys and the logo only. App icons come from `scripts/generate-icons.mjs`.
- `--nav-h` already includes the iPhone home-bar space on phones. Do not add the safe area again.
- The timeline, map credits and zoom buttons sit above each other at the lower right. Move them together. The credits must stay visible, because the map licence requires it.
- The place sheet moves without a React render for each step (`BottomSheet.tsx`), and `src/lib/sheet.ts` decides where it stops. A finger that rests before lifting is not a flick.
- Only a change of the address opens a place (`openFromAddress` in `Globe.tsx`). When it also ran on a change of selection, a closed place opened again and had to be closed twice.
- Only the globe's map credit is lifted (`.globe-map` in `index.css`). A small map in a page keeps its credit in its corner, or it covers the pins.
- Pinch zoom on text is blocked on purpose, for the globe.

### Access

- `PUBLIC_READ` in Netlify decides whether visitors can read without the passcode. Changing it is the owner's decision.
- Visitors never see named pins, home included. Every write needs the passcode, and so do the search and photo lookups.

## Working on it

Before a commit:

```bash
npm run lint
npm run typecheck
npm run build   # also runs the tests, the secret scan and the content policy check
```

- Check changed screens at 320 and 390 px wide, in light and dark, with very long names and with an empty diary.
- `npm run dev` needs a database. To check screens without one, run Vite with a small plugin that answers `/api/session` and `/api/atlas` with sample data. That setup is not in the repo.
- After a push, wait for the Netlify deploy, then open the live site and look for console errors. A "blocked inline script" message comes from Netlify's own badge.
- Change `VERSION` in `public/sw.js` when old cached files must be dropped.
- A schema change needs `npm run db:generate`. Migrate the live database, with the owner's yes, before pushing code that depends on it.
- One review of a change is enough. If a fix keeps causing new findings, stop and rethink the rule instead of patching the next case.

## Open, not planned

- Older automatic photos are still stored as `manual`. Relabelling those rows once would remove the special case, but it is a live database write. Ask first.
- Uploaded pictures are not part of the backup file.

## Keeping this file useful

Update it in the same commit as a change that alters a decision, a rule or the open list. Replace what is out of date instead of adding a log: git has the history.

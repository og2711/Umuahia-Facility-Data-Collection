# Facility Data Collection (NMDPRA field app)

A mobile web app for field officers to capture petroleum facilities. It works offline and is ready to install as a PWA.

## What it collects

| Field | Required | Notes |
|---|---|---|
| Facility type | yes | LPG Add-On, LPG Plant, Filling Station, PMS/AGO Storage |
| Station / facility name | yes | |
| Coordinates | yes | GPS capture keeps the best fix for up to 30 s; manual entry allowed |
| Photo 1 and Photo 2 | yes | **Camera** (stamped with date/time and coordinates) or **Gallery** (stamped "Gallery" with the file's date, since it may be from another time or place); resized to 1600 px. Tap any photo to view it full screen. |
| License status | yes | Licensed (Valid), Expired, Under Renewal, Not Licensed |
| LGA, address, license no., expiry, remarks | no | |
| Field officer, timestamps, GPS accuracy | automatic | |

Change the dropdown values in `js/config.js`.

## Run locally

No build step. Serve the folder over HTTP:

```bash
python3 -m http.server 8080
# or: npx serve .
```

Open http://localhost:8080.

**Testing on a phone:** GPS, the camera and offline mode need HTTPS (localhost is the only exception). Use a tunnel, e.g. `npx localtunnel --port 8080` or `ngrok http 8080`, and open the https URL on the phone.

## Home-screen map

The home screen shows **every facility in the database**, from all officers, on a map of Abia State. Each marker's colour shows the license status and its shape shows the facility type, with counts for both in the legend. The map can't be panned outside the state, and everything outside the state boundary is greyed out. Saving a point outside Abia asks the officer to confirm.

- **Search** looks through every facility in the database by name, LGA, address, license no., officer, type and status. All words must match, e.g. `aba expired`. The type filter and the **All facilities / My records** toggle narrow it further, and the map follows the same filters.
- The database is downloaded to the phone after sign-in, after each upload, every 5 minutes while the app is open, and on **Sync now**. Search and the map therefore also work offline, using the last download.
- Tap a marker or a list item to see full details and photos. Photos of other officers' records load when online. **Edit record** appears only on your own records captured on this phone. **Directions** opens Google Maps.
- The Abia boundary comes from [geoBoundaries](https://www.geoboundaries.org) (GRID3, CC BY 4.0) and is saved in `js/abia-boundary.js`.
- The ⤢ button zooms back out to the whole state. The expand button opens the map full-screen; close it with ✕, the phone's Back button or Esc.

## Summary

The bottom of the home screen summarises whatever the list and map are showing, so it follows the search, type filter and All/My records toggle:

- Headline counts: total facilities, licensed, illegal and abandoned (with % of total)
- Bars by license status and by facility type
- A bar per LGA, split by license status (tap or hover a segment for its numbers)
- A facility type × license status table with exact counts and totals

- **Colour = license status**, **shape = facility type** (circle, square, triangle, diamond, star). Change them in `licenseStatusColors` and `facilityTypeShapes` in `js/config.js`. Statuses without a colour show in grey.
- Base map tiles come from OpenStreetMap. Areas an officer has already viewed are cached, so they still show offline (up to about 3,000 tiles); markers always show, even without tiles.
- OpenStreetMap's free tiles are fine for a small team. For heavy use, switch the tile URL in `js/map.js` to a provider such as MapTiler or Stadia Maps (free tiers available).

## Data and export

- Records and photos are stored on the device (IndexedDB) and survive going offline and closing the app.
- **Export → ZIP** downloads `facilities.csv`, `facilities.geojson` and a `photos/` folder. The CSV's `photo1File` / `photo2File` columns give each record's photo filenames.
- The GeoJSON opens directly in QGIS, ArcGIS or geojson.io.
- An orange dot marks records that haven't been exported yet.

⚠️ Data only exists on the phone until it's exported. Clearing browser data or uninstalling the app deletes it.

## Deploying as a PWA

Host the folder on any HTTPS static host (Netlify, Vercel, GitHub Pages, Cloudflare Pages). Officers open the URL once, then choose **Add to Home Screen** (Android Chrome shows an install prompt). After that the app opens full-screen and works offline.

When you deploy changes, bump `VERSION` in `sw.js` so devices get the new files.

## Supabase backend (cloud sync)

When `js/supabase-config.js` has a URL and key, the app requires officers to sign in and uploads records automatically. With the values left empty, it runs local-only (export only, no login).

### One-time setup

1. Create a project at [supabase.com](https://supabase.com). Pick a region close to Nigeria (e.g. `eu-west` or `af-south-1` if offered).
2. **SQL Editor →** paste and run [`supabase/schema.sql`](supabase/schema.sql). This creates:
   - `profiles`: one row per user, with a `role` of `officer` or `admin`
   - `facilities`: one row per captured facility
   - a private storage bucket `facility-photos`, with files saved as `<officer_id>/<record_id>/photo1.jpg`
   - Row Level Security: every signed-in officer can see all facilities and photos; officers can only add and edit their own records and can't delete anything; admins can edit and delete anything
3. **Authentication → Sign In / Providers → Email:** turn **off** "Allow new users to sign up", so only accounts you create can log in.
4. **Project Settings → API:** copy the Project URL and the `anon` (publishable) key into `js/supabase-config.js`.

### Updating an existing project

[`supabase/schema.sql`](supabase/schema.sql) always holds the full setup. If you ran an older version, run the files in [`supabase/migrations/`](supabase/migrations/) that you haven't run yet:

- `002_shared_read.sql`: all signed-in officers can view every facility (shared map and search)
- `003_avatars.sql`: profile pictures (private `avatars` bucket; each officer can only replace their own picture)
- `004_industrial_facility.sql`: allows the "Industrial Facility" type

If you add or rename a facility type in `js/config.js`, update the `facility_type` check in the database the same way, or records of that type will fail to upload.

### Adding officers

**Authentication → Users → Add user → Create new user**: enter their email and a password, and tick *Auto Confirm User*. To set their display name, run this in the SQL Editor:

```sql
update profiles set full_name = 'Chinedu Okafor' where id = (select id from auth.users where email = 'chinedu@example.com');
```

To make someone an admin:

```sql
update profiles set role = 'admin' where id = (select id from auth.users where email = 'supervisor@example.com');
```

### How sync behaves

- Each save goes to the phone first, then uploads in the background. Uploads run after every save, when the phone comes back online, when the app is reopened, every 60 s, and when the officer taps **Sync now**.
- An orange dot means waiting to upload. A red dot means the upload failed; tap it to see the error, and it is retried automatically.
- Officers can edit their records after upload, which updates the server copy. They can't delete records that have already uploaded; an admin deletes those in the Supabase dashboard.
- Sign-in needs a connection the first time. After that, officers can work offline for days and records upload when they reconnect.
- If several officers share one phone, each one only uploads and edits their own records.

### Viewing the data

- **Table Editor → facilities** shows all rows. You can download them as CSV from there.
- Photos are under **Storage → facility-photos**.
- For a map, connect QGIS to the Postgres database (Project Settings → Database → connection string) and add `facilities` as a point layer using the `lng` and `lat` columns.

## Suggested next steps

1. **Admin dashboard**: a web page for supervisors with a map, filters by type/LGA/license status, and photo previews.
2. **Pull to device**: download an officer's past records when they sign in on a new phone.

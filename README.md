# Winter Route

A private, schedule-based trip planner for two people. A static site (no build
step) that keeps its data in Supabase and on the device, so it also works in a
tunnel or at sea.

The map never asks for a device location. The marker is where the saved
timetable says you should be, moved along a traced route.

## What is and is not in this repository

This repository is the application only. It contains **no itinerary, dates,
bookings, links, notes or route lines**. Those live in three Supabase tables
and are fetched after a personal access code is accepted. The publishable
Supabase key in `docs/js/config.js` is public by design and opens nothing by
itself.

## How access works

* `temp_trip`, `temp_trip_members`, `temp_trip_docs` have row level security on,
  no policies, and no grants for the browser roles. The Data API cannot read or
  write them.
* The only doors are two functions, `temp_trip_pull` and `temp_trip_push`. Both
  require a personal access code; only its SHA-256 hash is stored. Without a
  valid code they answer `{"ok": false}`.
* No Supabase Auth account or setting is involved.

`sql/schema.sql` creates all of it and can be run more than once.

### Changing an access code

Pick a new code of at least 16 letters and digits and run, in the Supabase SQL
editor (slot `a` or `b`):

```sql
update public.temp_trip_members
   set code_hash = encode(sha256(convert_to(upper(regexp_replace('NEW-CODE-HERE', '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex')
 where slot = 'a';
```

### Removing everything

```sql
drop function if exists public.temp_trip_push(text, jsonb);
drop function if exists public.temp_trip_pull(text, bigint);
drop function if exists public.temp_trip_member(text);
drop table if exists public.temp_trip_docs, public.temp_trip_members, public.temp_trip;
```

## Saving and two phones

Every change is written to the device first (IndexedDB) and queued. When there
is a connection the queue is sent; a save based on an outdated copy is refused
by the server and merged on the phone field by field. If both people changed
the same field, the other phone's value is shown and yours is kept until you
choose. Each phone asks the server for changes every few seconds while open.

## Places as a table

`public.temp_trip_places` is a view over the saved plan with one row per place
(`day, name, address, lat, lon, found, start_time, minutes, category, note,
status`). It can be read and written with ordinary SQL in the Supabase SQL
editor; each write takes a new revision, so both phones show it within seconds.
Only `name` is required. Leave `lat`/`lon` empty and a phone looks the address
up and saves the pin (`found` shows what it matched). What is added in the app
appears in the view as well. The browser roles cannot use it.

```sql
insert into public.temp_trip_places (day, name, address, start_time, minutes, category, note)
values ('2030-01-03', 'Old Church', 'Kirkegata 1, Byen', '13:00', 60, 'attraction', 'West door');
update public.temp_trip_places set status = 'done' where name = 'Old Church';
```

On the map, a day shows its own places; zoomed in to a town, the places of the
other days appear too, smaller and with their date.

## The catalogue of places

`docs/js/places-data.js` holds the places offered for each day, sealed
(AES-256-GCM). It names the towns and days of one trip, and this repository is
public, so it opens only on a phone that holds an access code: the key is
derived from the code on the phone. `tools/build-places.mjs` builds it from
research notes and the stored code hashes, neither of which is kept here.

## Releasing

`docs/sw.js` stores each release whole on the phone and serves it from there,
so a start without a signal is instant and files of two releases never mix.
**Change `VERSION` in `docs/sw.js` on every release**, and list any new file in
`FILES` (a test checks the list). Phones fetch a new release in the background
and use it from the next start.

## Run it locally

```bash
npm install
npm run dev      # http://localhost:8787 with an in-process Postgres (PGlite) running sql/schema.sql
npm test         # access rules, the save protocol, two simulated phones, the schedule engine
```

The local server stands in for the Supabase Data API and calls the functions as
the `anon` role. Give it a setup file with a trip and two code hashes:
`node tools/dev-server.mjs --setup your-setup.sql`.

## Layout

| Path | What |
| --- | --- |
| `docs/` | The site as served by GitHub Pages |
| `docs/js/engine.js` | Schedule engine: current activity, next commitment, margins, conflicts, scheduled position |
| `docs/js/store.js` | Local-first store, outbox, merge, sync |
| `docs/js/map.js` | MapLibre map, route layers, markers |
| `docs/js/sun.js`, `docs/js/scenic.js` | Daylight (computed on the phone) and landmarks along a traced line, timed from the timetable |
| `docs/js/wx.js`, `docs/js/live.js` | Optional outside data: forecast, warnings, waves, aurora index, live running information |
| `docs/js/views-road.js`, `docs/js/offline.js` | Change feed, safety card, card for tomorrow, day notes; saving map tiles for the route, backup file |
| `docs/js/places.js`, `places-data.js`, `views-places.js` | Places worth a visit where the plan goes, with opening on the day; the details sheet; the trip review. The data file is sealed, see above |
| `docs/sw.js` | Offline worker: one stored release, kept map tiles |
| `docs/js/views-extra.js` | Day outlook, bookings and search, shared costs, calendar export |
| `sql/schema.sql` | Tables and the two access functions |
| `tests/` | Tests (invented data only) |

## Credits

MapLibre GL JS, Preact and htm, Schibsted Grotesk (SIL OFL). Background maps
by OpenFreeMap (© OpenMapTiles, © OpenStreetMap contributors) and © Kartverket. Place search by Photon
(OpenStreetMap data). Weather, warnings and waves from MET Norway. Live running
information from Entur. Aurora index from NOAA SWPC.

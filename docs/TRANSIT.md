# UTS in CavMaps

The Expo Go app displays UVA bus routes, stops, live vehicles and stop arrival
predictions. Both mobile and web can request schedule-based UTS directions.
No transit API key, account, or additional native module is needed.

## Try it

Keep `npm run dev:api` and `npm run dev:mobile` running in separate terminals and
scan Expo's QR code. Tap **UTS** beside Explore Grounds in the bottom sheet:

1. Pick a route to focus its colored line and stops.
2. Pick a stop to see upcoming buses across routes serving that physical stop.
3. Tap **Walk to this stop** to request campus walking directions.

For a bus trip, select a destination, choose **UTS**, then **Get directions**.
Select a starting building with **Start here** first if you do not want to use GPS.
The itinerary includes walking, waiting, boarding, riding and any transfer.
Estimated arrival times come from the schedule; the stop panel shows separate live
predictions. A bus itinerary does not start GPS turn-by-turn guidance.

## Data sources

- [Official UVA GTFS download](https://uva.transloc.com/Secure/Admin/Reports/GTFSDownload.aspx),
  also indexed by [Transitland](https://www.transit.land/feeds/f-university~of~virginia).
  The download is publicly readable without signing in despite its URL path.
- [UVA's public tracker](https://uva.transloc.com/) uses these read-only endpoints
  under `https://uva.transloc.com/Services/JSONPRelay.svc/`:
  - `GetRoutesForMapWithScheduleWithEncodedLine?isDispatch=false`
  - `GetMapVehiclePoints?isPublicMap=true`
  - `GetStopArrivalTimes?stopIds=<physical-stop-id>&version=2`
- [Official service information](https://parking.virginia.edu/transitroutes)
  describes schedules, breaks, detours and UVA Ride. The app links to the tracker.

GTFS supplies route geometry, ordered stop times, service calendars, exceptions,
frequency intervals and accessibility metadata. The public tracker catalog maps
GTFS route/stop IDs to live provider IDs and filters out non-public routes. Route
variants stay separate even when they share a name. GTFS stops can be route-specific;
arrival requests use the provider's shared physical stop ID.

The October 2, 2026 import contains 15 public route variants, 204 route-specific stop
records, 15 shapes and 132 usable trips. These counts are observations of that
snapshot, not constants. Future imports discover the current public route list.

## Refresh the schedule

```sh
npm run ingest:gtfs
```

Each run downloads fresh data and rebuilds transit search entries. The importer
validates the complete feed before replacing the canonical
`data/processed/transit.json`. Failed downloads/parsing preserve the previous
snapshot. It uses the system `unzip` command with explicit member names and size
limits. `npm run ingest:gtfs -- --offline` reprocesses the saved archive/catalog
and preserves the original feed timestamp; it does not claim to refresh service.

For local file mode, restart `npm run dev:api` after ingestion. With Supabase or
PostGIS configured, apply the new migration once, then import the refreshed data
using trusted owner/editor credentials:

```sh
npm run db:migrate
npm run db:import
```

Migration `004_transit.sql` adds the RLS-protected `transit_feeds` table. The API
login remains read-only. Imports replace the full feed within the campus import
transaction. API database snapshots refresh every five minutes; restarting the API
loads the new feed immediately. Existing hosted databases must migrate before
starting this API version. No hosted database is modified by a local file preview.

Schedule ingestion and database import daily in your deployment environment,
and after announced service changes. This repository does not provision a hosted
scheduler. The mobile app warns when the feed is over seven days old; the API
rejects new transit itineraries when the snapshot is over 30 days old. Calendars
still determine which services run; a recently downloaded feed does not itself
prove that a service is operating.

## Live updates and offline behavior

While UTS is open, mobile polls every 15 seconds and refreshes on foregrounding.
The API shares/coalesces vehicle and arrival requests for 15 seconds and route
operating status for 60 seconds, with an overall 40 upstream requests/minute/process
budget. Responses have time/size limits and fixed upstream destinations. No client
can supply a provider URL. Multiple server replicas need coordinated limits at
deployment level.

Live endpoints send `Cache-Control: no-store`. Failed polls retain labeled last-known
data briefly: checks become stale after 30 seconds, vehicle fixes/predictions expire
after 90 seconds, and route operating flags expire after two minutes. Backgrounding
hides vehicles and predictions. Only the public route/stop/shape catalog is saved
on the phone. Live bus positions, predictions and user location are not persisted.
Offline basemaps and offline trip planning are not guaranteed.

UVA's current vehicle `TimeStamp` includes an inconsistent UTC offset; the adapter
uses the provider's `Seconds` fix age instead. Arrival `EstimateTime` values use
their absolute timestamps. Tests cover timestamp aging, provider failure, shared
requests, physical stop mapping, foreground transitions and late responses.

## Planning limits

- Depart-now search covers two hours, four nearby physical stop groups within
  750 meters at each end, and walking paths of at most 1,100 meters per end.
- At most one transfer, at a matching physical stop, with a one-minute transfer
  allowance plus boarding margin. The planner does not assume an unverified
  crossing to a stop on the opposite side of a road.
- Non-exact frequency schedules estimate a half-headway wait. Estimated departure
  and arrival times are not live predictions or guarantees of available service.
- Service calendars include weekday/date restrictions, exceptions and GTFS times
  after midnight. Fresh provider operating flags can exclude inactive variants.
  The planner cannot infer holiday changes missing from the source data.
- Wheelchair requests require explicit accessible boarding and trip metadata.
  Unknown metadata is not treated as confirmation. Walking access also uses the
  existing campus graph and closure checks.
- Route shapes come from the GTFS snapshot; newly changed detours may lag until
  ingestion. Live positions and provider notices do not rewrite the walking graph
  or route shape. UVA Ride booking stays in the official TransLoc app.
- The public JSON endpoints are used by UVA's tracker but are not a documented
  versioned integration contract. Provider changes can interrupt live data;
  CavMaps displays availability/staleness and links to the official tracker.

## Validation

```sh
npm run test:transit
npm test
npm run test:mobile
npm run test:mobile -- --preset jest-expo/android
npm run typecheck
npm run typecheck:mobile
```

Tests exercise CSV parsing, calendars/exceptions, overnight service, frequency
estimates, direct trips, transfers, closures, inaccessible/unknown service, stale
feeds, live cache behavior, API validation, database import/RLS, and mobile
browsing/arrival/direction flows. Expo bundle exports verify compilation; actual
map rendering and permissions still need a physical iOS/Android device check.

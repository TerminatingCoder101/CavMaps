# CavMaps

Apple Maps–style campus navigation for the **University of Virginia** (Charlottesville Grounds).

The public mobile app requires **no user account or login**. Expo Go developer sign-in
is separate. Read-only Supabase/PostGIS integration, closure-aware routing and a
public campus-data cache are described in [Security and deployment](docs/SECURITY.md).

The app uses **authoritative OSM + UVA GTFS data**, with a PostGIS schema, mode-aware routing engine (A*), searchable buildings/rooms/stops/routes, and a polished MapLibre web UI.

## Quick start

```bash
# 1. Install
npm install

# 2. Ingest campus + transit data (Overpass + TransLoc GTFS)
npm run ingest

# 3. Run API + web (two terminals)
npm run dev:api
npm run dev:web

# Preview on your phone in Expo Go (install separately)
npm install --prefix apps/mobile
npm run login:mobile  # use the same Expo account in Expo Go
npm run dev:mobile   # scan the QR code; keep dev:api running

# Validate production iOS + Android JavaScript bundles
# First configure EXPO_PUBLIC_API_URL with your deployed HTTPS API
npm run build:mobile
```

- Web: http://localhost:3000  
- API: http://localhost:4000/health  

The mobile app uses Expo SDK 57 and Expo Go-compatible maps and location APIs.
Install Expo Go on your phone, connect it to the same Wi-Fi as your Mac, and scan
the terminal QR code (iPhone Camera or Android Expo Go).

For local Mac, simulator, phone, school Wi-Fi, and store build instructions, see [Running and deploying mobile](docs/MOBILE.md). Development builds automatically use the Expo host for the API. An explicit `EXPO_PUBLIC_API_URL` overrides this; `localhost` refers to the phone itself unless Android USB forwarding is configured.

Optional local PostGIS (set `CAVMAPS_DB_PASSWORD` first, then follow the migration and role setup in [Security and deployment](docs/SECURITY.md)):

```bash
docker compose up -d postgis
```

## What’s real vs placeholder

| Dataset | Status |
|--------|--------|
| Campus buildings, roads, paths, bike, parking, POIs | **Real** — OpenStreetMap via Overpass |
| UTS routes, stops, shapes, calendars and trips | **Real** — [official UVA TransLoc GTFS](https://uva.transloc.com/Secure/Admin/Reports/GTFSDownload.aspx) |
| Room numbers (e.g. Rice 340) | **Placeholder** until UVA GES space data |
| Walking / bike / drive routing | Campus graph routing with approximate building access; drive has no turn restrictions, traffic, or parking availability |
| UTS trip planning | GTFS schedule estimates for direct trips and one transfer, with walking access |
| Live UTS buses and arrivals | Public UVA TransLoc feeds, refreshed every 15 seconds in the mobile app |
| Construction / traffic | Database-backed notices and closure avoidance; optional server-side traffic provider |

## Monorepo layout

```text
apps/mobile              React Native + Expo Go + TypeScript + react-native-maps
apps/web                 Next.js + MapLibre UI
services/api             Fastify API (layers, search, transit)
services/data-ingestion  OSM + GTFS → data/processed
packages/types           Shared domain types
packages/database        PostGIS SQL schema
packages/routing-core    A* graph engine (Phase 2+)
packages/ui              Design tokens
data/                    Raw + processed geospatial assets
docs/                    Architecture, sources, phased plan
```

## Docs

- [Security and deployment](docs/SECURITY.md)
- [UTS transit: usage, refresh and limits](docs/TRANSIT.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Data sources](docs/DATA_SOURCES.md)
- [Phased plan](docs/PHASED_PLAN.md)

## Credentials

No API keys required for Phase 1 (Carto Positron basemap + public Overpass + public TransLoc GTFS).

Optional later: MapTiler/Mapbox style tokens or UVA ArcGIS Portal access for official building/room GIS. The UTS integration needs no API key.

## Building-to-building directions

Select your current building and choose **Start here**, then select another building,
choose **Directions**, and select **Bike** (on mobile, tap **Route by bike**).
Without a selected start, directions use device location when available.
Bike routes allow outdoor sidewalks and walkways by default, preserve explicit
bicycle/access restrictions, and avoid stairs and indoor riding. Restricted riding
segments can remain walking legs where pedestrian access is allowed.
The short connection from an indoor position to the outdoor network is approximate;
there is no indoor floor plan or verified entrance routing yet. Driving includes
walking access to nearby roads and estimated travel time, without turn-restriction handling or confirmed parking in local mode. Configure
`TOMTOM_API_KEY` on the API server for traffic-aware driving routes. Select **UTS**
for schedule-based bus trips. Tap **UTS** in the mobile home sheet to browse route
lines, live buses, stop arrivals, and walking directions to a stop. Refresh the
transit dataset with `npm run ingest:gtfs`; see [UTS setup](docs/TRANSIT.md).

Run `npm run test:routing` for graph restrictions, building access, and a Rice Hall
to Rotunda regression against the processed campus data. Re-run `npm run ingest:osm`
after updating the network extract to preserve mode access and one-way tags.

Indoor data requirements and next steps: [Indoor navigation data](docs/INDOOR_DATA.md).

Live GPS guidance, route previews, and optional Google Street View setup: [Live navigation](docs/LIVE_NAVIGATION.md).

Route choices list fastest first, shortest distance second, then other alternatives.
Walking, bike and driving navigation automatically reroutes after sustained off-route GPS fixes. UTS displays a trip itinerary and separate live arrivals; it does not run GPS bus navigation.

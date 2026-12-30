# Current account-free architecture

The primary mobile app is React Native + Expo SDK 57 + TypeScript, with
react-native-maps (Apple Maps on iOS, Google Maps on Android). It uses React hooks,
one shared map/navigation screen, and foreground Expo location. Public users have
no authentication flow. The existing Next.js/MapLibre web client is retained.

Both clients call the existing Fastify API. Production uses a read-only PostgreSQL
login against Supabase-hosted PostGIS. Trusted migration/import tools use separate
owner/editor logins. No database credentials or Supabase service key reach clients.
Existing public tables have RLS; private audit data has no public access.

Static GeoJSON snapshots refresh on the API every five minutes; active notices
refresh every 30 seconds. Walking, bicycle, driving and walking-access graph searches
avoid closed polygons. Stale live restrictions block new routes in database mode.
Local file mode remains available for Expo Go development without cloud credentials.
The app caches public buildings and supports cached name search; offline route
calculation and guaranteed offline basemaps are not implemented.

[Security, database setup, permissions, operational limits and verification](SECURITY.md)
are the current implementation reference. The design notes below describe the
original foundation and future features. Indoor routing remains incomplete.
UTS now has a bounded schedule planner and separate live bus/arrival feeds.

## Original design notes

## Goals

Build a production-oriented UVA campus navigation platform:

- Outdoor + (eventually) indoor routing
- Four modes: walk, bike, drive, UVA transit
- Accessibility as a first-class constraint
- Time-aware construction and dynamic traffic weights
- Shared routing core usable by web and future mobile clients

## Stack

| Layer | Choice | Why |
|------|--------|-----|
| Web | Next.js 15 + TypeScript + MapLibre GL | Fast UI, no Mapbox license required for OSM-style basemaps |
| API | Fastify (Node/TS) | Same language as routing-core; low overhead GeoJSON serving |
| Types | `@cavmaps/types` | Single contract for search, routes, transit |
| Routing | `@cavmaps/routing-core` A* | Campus-specific attributes (stairs, elevators, modes) |
| DB | PostgreSQL + PostGIS | Spatial indexes, graph materialization, GTFS joins |
| Ingestion | Overpass + GTFS scripts | Update data without editing application code |

## Data flow

```text
OSM Overpass ─┐
UVA GTFS ─────┼─► data-ingestion ─► data/processed/*.geojson
UVA GES* ─────┘         │
                        ▼
                   API DataStore ──► Web MapLibre layers + search
                        │
                   (Phase 2+) PostGIS ─► Graph Builder ─► A* ─► Directions
```

\* Official UVA Facilities / GES ArcGIS layers when access is available.

## Routing pipeline (designed; Phase 2+)

```text
Map Data → Graph Builder → Routing Graph
  → Mode filter (walk|bike|drive|transit|indoor)
  → Accessibility filter (stairs/wheelchair)
  → Traffic × Construction weights
  → A* (alternatives)
  → Instruction generator (separate module)
```

Edge attributes include distance, travel time, mode, stairs, elevator, one-way, surface, slope, traffic multiplier, construction status.

## Indoor navigation architecture

Rooms and entrances are first-class entities (`rooms`, `entrances`, `floors`).

Target path for “Rice Hall Room 340”:

1. Resolve room → building + floor
2. Choose best entrance (accessible if requested)
3. Outdoor route to entrance
4. Indoor graph: entrance → elevator/stairs → corridor → room
5. Emit indoor turn-by-turn steps

Until indoor GIS arrives, room search returns building centroid with `source: placeholder`.

## Transit

The importer downloads official UVA GTFS and the public route catalog, validates
CSV and coordinates, and atomically replaces `transit.json`. This snapshot contains
route/stop/shape IDs, ordered stop times, calendars, exceptions and frequencies.
The API reads it from files or the RLS-protected `transit_feeds` table. Routes and
search results derive from the same snapshot so retired IDs do not reappear from
older database rows. Route names and academic-year geometry are not hardcoded.

The timetable planner searches departures over the next two hours with at most
one transfer at a shared physical stop. Walking connectors use the campus graph
and closures. Non-exact frequencies yield labeled schedule estimates. TransLoc
vehicle positions, operating status and stop predictions use separate bounded,
coalesced caches; no GTFS-Realtime protobuf endpoint is assumed. Mobile polls
every 15 seconds while active. See [UTS operations and limitations](TRANSIT.md).

## API surface (Phase 1)

| Endpoint | Purpose |
|----------|---------|
| `GET /health` | Liveness + data readiness |
| `GET /v1/layers` | Layer inventory |
| `GET /v1/layers/:name` | GeoJSON layer |
| `GET /v1/search?q=` | Fuzzy campus search |
| `GET /v1/buildings/:id` | Building feature |
| `GET /v1/transit/routes` | All GTFS routes |
| `GET /v1/transit/stops` | Stops GeoJSON |
| `GET /v1/transit/shapes` | Route geometries |
| `GET /v1/transit/catalog` | Public route, stop and shape snapshot |
| `GET /v1/transit/live` | Live vehicles and provider operating status; no-store |
| `GET /v1/transit/stops/:id/arrivals` | Predictions for a physical stop; no-store |
| `POST /v1/route` | Walk/bike/drive and schedule-based UTS trips, with active closures |

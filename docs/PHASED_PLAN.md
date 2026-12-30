# Phased Implementation Plan

## Phase 1 — Map foundation ✅ (this PR / milestone)

- [x] Monorepo scaffold (apps / services / packages / data)
- [x] PostGIS schema for buildings, rooms, network, transit, construction, traffic, graph
- [x] OSM ingestion (buildings, roads, paths, bike, parking, POIs, entrances)
- [x] Full UVA GTFS ingestion (all routes/stops/shapes in feed)
- [x] Fuzzy search (buildings, placeholder rooms, stops, routes, parking, POIs)
- [x] Fastify API for layers + search + transit
- [x] MapLibre web UI: search, layers, locate, place card, Apple Maps–inspired chrome
- [x] `@cavmaps/routing-core` A* engine stub ready for Phase 2

## Phase 2 — Walking routing

- Build pedestrian graph from `paths` + walkable roads + crosswalks
- Snap origin/destination to nearest nodes
- A* with walk mode; route polyline on map
- Turn-by-turn instruction generator (separate module)
- Multiple alternatives (fastest / quieter / accessible)

## Phase 3 — Building / room navigation

- Ingest UVA GES rooms/floors when available
- Entrance selection (accessible preference)
- Indoor graph scaffolding (elevators, stairs, corridors)
- “Rice Hall Room 340” end-to-end when indoor edges exist

## Phase 4 — Bike routing

- Mode filter: prefer cycleways; exclude stairs / pedestrian-only
- Bike parking as destinations / last-mile anchors

## Phase 5 — Driving + traffic

- Drive graph with one-ways, turn restrictions
- Route to parking / drop-off, not building centroid
- `traffic_segments` multipliers + incident types
- Construction closures affect drive edges

## Phase 6 — UVA transit

- Implemented: GTFS calendar/frequency-aware direct trips and one transfer
- Implemented: walking access, boarding/riding/transfer itinerary steps
- Implemented: public route catalog, GTFS shapes and stops, searchable route variants
- Implemented: public TransLoc JSON live vehicles and stop arrival predictions
- Future: broader transfer search, GTFS-Realtime trip updates if published

Current operation and limitations: [UTS integration](TRANSIT.md).

## Phase 7 — Construction system

- CRUD/time-aware construction objects
- Auto-expire; mode-specific graph invalidation
- Map visualization layer

## Phase 8 — Live navigation

- Continuous location tracking
- Re-route prompts (“Faster route — save 4 min”)
- Transit delay awareness + accessibility profiles

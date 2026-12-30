# UVA Geographic & Transit Data Sources

Investigated for CavMaps. Prefer official APIs / downloadable datasets over scraping.

## Confirmed / in use (Phase 1)

### 1. OpenStreetMap (Overpass API)

- **Use:** buildings, highways, footways, cycleways, parking, entrances, dining/library POIs
- **License:** ODbL
- **BBox:** `38.025,-78.535,38.055,-78.480` (UVA Grounds–focused)
- **Relation:** [University of Virginia (4218705)](https://www.openstreetmap.org/relation/4218705)
- **Ingestion:** `services/data-ingestion` → `data/processed/*.geojson`

### 2. UVA University Transit Service — GTFS (TransLoc)

- **Static GTFS:** https://uva.transloc.com/Secure/Admin/Reports/GTFSDownload.aspx  
- **Also indexed:** Transitland feed `f-university~of~virginia`
- **Contains:** agency, routes, stops, trips, stop_times, shapes, calendar, frequencies
- **Public routes:** taken from the tracker catalog; preserves separate day/evening, detour and event variants, and excludes non-public training routes
- **Do not hard-code route lists** — refresh GTFS and rebuild processed layers

## Official UVA GIS (preferred next)

### UVA Facilities Management — Geospatial Engineering Services (GES)

- Portal: https://www.fm.virginia.edu/depts/operations/ges.html  
- Products: Visitor Map, Bicycle Map, Parking & Transportation routes, accessibility, construction, **interior space / floorplans**
- Contact: UVAGES@virginia.edu  
- **Action:** request public FeatureServer access or licensed extracts for buildings, rooms, construction, parking

### UVA Parking & Transportation

- Transit routes overview: https://parking.virginia.edu/transitroutes  
- Real-time rider UI: TransLoc (UVA)  
- **Live integration:** public read-only TransLoc JSON endpoints supply vehicle positions, operating status and stop arrivals; see [UTS integration](TRANSIT.md). These are not GTFS-Realtime protobuf feeds.

## City / regional GIS

### Charlottesville Open Data (ArcGIS)

- FeatureServer: https://gisweb.charlottesville.org/arcgis/rest/services/Public/OpenData_1_UpdateAll/FeatureServer  
- Useful layers: Road Centerlines (130), Sidewalks (132), Walkways (133), Parking Areas (135), Address Points (127), Street/Sidewalk Closure Permits (195), UVA Owned City Parcels (137)
- Additional: `UVA_Routes` MapServer on city GIS

### Virginia / statewide

- VDOT / VGIN road networks for driving beyond campus (Phase 5)

## Indoor / rooms

| Source | Notes |
|--------|------|
| UVA GES space management (FMS:Workplace) | Authoritative rooms/floors — **not publicly downloadable**; request access |
| OSM indoor tags | Sparse on Grounds — useful later as supplemental |
| Placeholder room list | Temporary for search UX (`Rice 340`, etc.) clearly marked |

## Construction / traffic

| Source | Notes |
|--------|------|
| UVA GES construction maps | Preferred authoritative campus closures |
| Charlottesville closure permits layer | City ROW closures |
| Traffic | No free campus traffic feed identified yet — architecture supports dynamic multipliers; seed from OSM speeds until a feed exists |

## Update policy

1. Periodic `npm run ingest` (OSM + GTFS)
2. Validate geometry / required fields
3. Normalize into `data/processed` (and later PostGIS)
4. Rebuild routing graph (Phase 2+)
5. Never require source-code edits to add a bus route or building

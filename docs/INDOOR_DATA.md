# Adding indoor navigation data

The current API reads processed GeoJSON/JSON files. Room search entries are
placeholders at building centroids. The SQL schema has floors, rooms, and entrances,
but the API does not yet load an indoor network from that database. Running the
current ingestion command or importing room polygons alone will not enable indoor
routing. There is no indoor import command yet.

## Get a pilot dataset

Start with one building, such as Rice Hall, and request permission to use its
floor plans and room data in a public navigation app. UVA Geospatial Engineering
Services maintains interior floorplans and space information. Contact
UVAGES@virginia.edu; ask for an authorized GIS/ArcGIS export, GeoJSON, GeoPackage,
or CAD floor-plan extract, plus the coordinate system and floor identifiers.
If only a PDF is available, it needs georeferencing and manual tracing of the
walkable network. A room list alone supports search, not corridor directions.

Official contacts and document request information:
- https://www.fm.virginia.edu/depts/operations/ges.html
- https://www.fm.virginia.edu/resources/buildinginfo.html

## What to request

- Stable building ID and floor IDs/labels (including basements and mezzanines).
- Room numbers and names, room outlines where available, and each room's door location.
- Corridor centerlines and intersections, with connections to room doors.
- Public building entrances, with locations and the floors they connect to.
- Stairs, elevators, ramps, and explicit connections between their served floors.
- Accessible entrances and routes, door/access restrictions, public hours,
  source date, and permission to display and redistribute the data.

Prefer georeferenced geometry with its original coordinate reference system.
Normalize map geometry to WGS84 longitude/latitude while keeping building and
floor identifiers on every feature. Room navigation should terminate at a door,
not at a polygon centroid behind a wall.

## Implementation after obtaining the data

1. Add an importer for the actual source format; validate IDs, coordinates,
   floor references, door connections, and access attributes.
2. Replace placeholder room entries with verified room/door positions and floor
   metadata in search results.
3. Build indoor graph nodes keyed by building + floor + node ID. The existing
   outdoor graph keys only longitude/latitude: reusing that key indoors would
   incorrectly join corridors on different floors.
4. Add explicit stair/elevator edges between floors and connect public entrances
   to the outdoor walking graph. Keep indoor legs in walking mode for bike trips.
5. Add floor-aware route geometry/instructions and a floor selector to both UIs.
6. Test entrance-to-room, room-to-room, floor changes, accessible routes, and
   locked/restricted connections against a walkthrough of the actual building.

Accurate indoor route planning does not itself provide live indoor positioning.
Initially, let users choose their building, floor, and starting room; an indoor
positioning system would be a separate addition.

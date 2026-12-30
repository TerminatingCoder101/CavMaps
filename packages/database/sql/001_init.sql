-- CavMaps PostGIS schema (Phase 1 foundation)
-- Designed for campus-scale spatial queries and mode-aware routing graphs.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------------------
-- Core locations
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS buildings (
  id            TEXT PRIMARY KEY,
  osm_id        TEXT,
  name          TEXT NOT NULL,
  short_name    TEXT,
  abbreviation  TEXT,
  aliases       TEXT[] NOT NULL DEFAULT '{}',
  address       TEXT,
  centroid      GEOMETRY(Point, 4326) NOT NULL,
  footprint     GEOMETRY(MultiPolygon, 4326),
  floors        INTEGER,
  wheelchair    TEXT CHECK (wheelchair IN ('yes', 'no', 'limited', 'unknown')),
  source        TEXT NOT NULL DEFAULT 'osm',
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS buildings_centroid_gix ON buildings USING GIST (centroid);
CREATE INDEX IF NOT EXISTS buildings_footprint_gix ON buildings USING GIST (footprint);
CREATE INDEX IF NOT EXISTS buildings_name_trgm ON buildings USING GIN (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS buildings_abbr_idx ON buildings (abbreviation);

CREATE TABLE IF NOT EXISTS floors (
  id            TEXT PRIMARY KEY,
  building_id   TEXT NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  level         TEXT NOT NULL,
  name          TEXT,
  outline       GEOMETRY(MultiPolygon, 4326),
  UNIQUE (building_id, level)
);

CREATE TABLE IF NOT EXISTS rooms (
  id            TEXT PRIMARY KEY,
  building_id   TEXT NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  floor_id      TEXT REFERENCES floors(id) ON DELETE SET NULL,
  number        TEXT NOT NULL,
  name          TEXT,
  kind          TEXT NOT NULL DEFAULT 'room',
  position      GEOMETRY(Point, 4326),
  wheelchair    BOOLEAN,
  source        TEXT NOT NULL DEFAULT 'placeholder',
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (building_id, number)
);

CREATE INDEX IF NOT EXISTS rooms_building_number_idx ON rooms (building_id, number);
CREATE INDEX IF NOT EXISTS rooms_position_gix ON rooms USING GIST (position);

CREATE TABLE IF NOT EXISTS entrances (
  id                   TEXT PRIMARY KEY,
  building_id          TEXT NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
  name                 TEXT,
  position             GEOMETRY(Point, 4326) NOT NULL,
  accessible           BOOLEAN NOT NULL DEFAULT false,
  vehicle_accessible   BOOLEAN NOT NULL DEFAULT false,
  level                TEXT,
  source               TEXT NOT NULL DEFAULT 'inferred',
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS entrances_position_gix ON entrances USING GIST (position);

-- ---------------------------------------------------------------------------
-- Network geometry (feeds graph builder)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS network_edges (
  id              TEXT PRIMARY KEY,
  osm_id          TEXT,
  geometry        GEOMETRY(LineString, 4326) NOT NULL,
  length_m        DOUBLE PRECISION NOT NULL,
  road_type       TEXT,
  surface         TEXT,
  one_way         BOOLEAN NOT NULL DEFAULT false,
  slope           DOUBLE PRECISION,
  has_stairs      BOOLEAN NOT NULL DEFAULT false,
  has_elevator    BOOLEAN NOT NULL DEFAULT false,
  accessible      BOOLEAN NOT NULL DEFAULT true,
  modes_walk      BOOLEAN NOT NULL DEFAULT false,
  modes_bike      BOOLEAN NOT NULL DEFAULT false,
  modes_drive     BOOLEAN NOT NULL DEFAULT false,
  base_speed_mps  DOUBLE PRECISION,
  source          TEXT NOT NULL DEFAULT 'osm',
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS network_edges_gix ON network_edges USING GIST (geometry);
CREATE INDEX IF NOT EXISTS network_edges_modes_idx
  ON network_edges (modes_walk, modes_bike, modes_drive);

CREATE TABLE IF NOT EXISTS parking (
  id            TEXT PRIMARY KEY,
  name          TEXT,
  kind          TEXT, -- lot | garage | bike | accessible
  geometry      GEOMETRY(Geometry, 4326) NOT NULL,
  capacity      INTEGER,
  accessible    BOOLEAN,
  source        TEXT NOT NULL DEFAULT 'osm',
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS parking_gix ON parking USING GIST (geometry);

CREATE TABLE IF NOT EXISTS poi (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL,
  position      GEOMETRY(Point, 4326) NOT NULL,
  aliases       TEXT[] NOT NULL DEFAULT '{}',
  building_id   TEXT REFERENCES buildings(id) ON DELETE SET NULL,
  source        TEXT NOT NULL DEFAULT 'osm',
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS poi_position_gix ON poi USING GIST (position);
CREATE INDEX IF NOT EXISTS poi_name_trgm ON poi USING GIN (name gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- Transit (GTFS-backed; engine does not hard-code route names)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS bus_routes (
  id               TEXT PRIMARY KEY,
  gtfs_route_id    TEXT NOT NULL UNIQUE,
  short_name       TEXT NOT NULL,
  long_name        TEXT NOT NULL,
  color            TEXT,
  text_color       TEXT,
  route_type       INTEGER NOT NULL DEFAULT 3,
  active           BOOLEAN NOT NULL DEFAULT true,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bus_stops (
  id                    TEXT PRIMARY KEY,
  gtfs_stop_id          TEXT NOT NULL UNIQUE,
  code                  TEXT,
  name                  TEXT NOT NULL,
  position              GEOMETRY(Point, 4326) NOT NULL,
  wheelchair_boarding   SMALLINT,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bus_stops_gix ON bus_stops USING GIST (position);
CREATE INDEX IF NOT EXISTS bus_stops_name_trgm ON bus_stops USING GIN (name gin_trgm_ops);

CREATE TABLE IF NOT EXISTS bus_route_stops (
  route_id      TEXT NOT NULL REFERENCES bus_routes(id) ON DELETE CASCADE,
  stop_id       TEXT NOT NULL REFERENCES bus_stops(id) ON DELETE CASCADE,
  sequence      INTEGER,
  PRIMARY KEY (route_id, stop_id)
);

CREATE TABLE IF NOT EXISTS bus_shapes (
  id            TEXT PRIMARY KEY,
  route_id      TEXT REFERENCES bus_routes(id) ON DELETE CASCADE,
  gtfs_shape_id TEXT NOT NULL,
  geometry      GEOMETRY(LineString, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS bus_shapes_gix ON bus_shapes USING GIST (geometry);

-- Stop times / trips can be loaded into dedicated GTFS tables later.
-- Static schedule + frequencies live in ingested GTFS files for Phase 6.

-- ---------------------------------------------------------------------------
-- Construction & traffic (time-aware)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS construction (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  geometry         GEOMETRY(Geometry, 4326) NOT NULL,
  type             TEXT NOT NULL,
  start_date       TIMESTAMPTZ NOT NULL,
  end_date         TIMESTAMPTZ NOT NULL,
  affected_modes   TEXT[] NOT NULL DEFAULT '{}',
  severity         TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'closed')),
  description      TEXT,
  source           TEXT NOT NULL,
  last_updated     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS construction_gix ON construction USING GIST (geometry);
CREATE INDEX IF NOT EXISTS construction_active_idx ON construction (start_date, end_date);

CREATE TABLE IF NOT EXISTS traffic_segments (
  edge_id               TEXT PRIMARY KEY REFERENCES network_edges(id) ON DELETE CASCADE,
  base_travel_time      DOUBLE PRECISION NOT NULL,
  current_travel_time   DOUBLE PRECISION NOT NULL,
  traffic_multiplier    DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  speed                 DOUBLE PRECISION,
  road_status           TEXT NOT NULL DEFAULT 'open',
  construction_status   TEXT NOT NULL DEFAULT 'none',
  last_updated          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Routing graph cache (materialized from network_edges + indoor later)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS graph_nodes (
  id            TEXT PRIMARY KEY,
  position      GEOMETRY(Point, 4326) NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'junction', -- junction | entrance | elevator | room | stop
  ref_id        TEXT
);

CREATE INDEX IF NOT EXISTS graph_nodes_gix ON graph_nodes USING GIST (position);

CREATE TABLE IF NOT EXISTS graph_edges (
  id                TEXT PRIMARY KEY,
  from_node         TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
  to_node           TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
  network_edge_id   TEXT REFERENCES network_edges(id) ON DELETE SET NULL,
  distance_m        DOUBLE PRECISION NOT NULL,
  base_travel_time  DOUBLE PRECISION NOT NULL,
  mode              TEXT NOT NULL, -- walk | bike | drive | transit | indoor
  bidirectional     BOOLEAN NOT NULL DEFAULT true,
  has_stairs        BOOLEAN NOT NULL DEFAULT false,
  has_elevator      BOOLEAN NOT NULL DEFAULT false,
  accessible        BOOLEAN NOT NULL DEFAULT true,
  attributes        JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS graph_edges_from_idx ON graph_edges (from_node);
CREATE INDEX IF NOT EXISTS graph_edges_to_idx ON graph_edges (to_node);
CREATE INDEX IF NOT EXISTS graph_edges_mode_idx ON graph_edges (mode);

-- ---------------------------------------------------------------------------
-- Search helpers
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS search_documents (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,
  title         TEXT NOT NULL,
  subtitle      TEXT,
  aliases       TEXT[] NOT NULL DEFAULT '{}',
  building_id   TEXT,
  room_number   TEXT,
  route_id      TEXT,
  position      GEOMETRY(Point, 4326) NOT NULL,
  search_text   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS search_documents_trgm ON search_documents USING GIN (search_text gin_trgm_ops);
CREATE INDEX IF NOT EXISTS search_documents_gix ON search_documents USING GIST (position);

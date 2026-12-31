import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { BusRoute, SearchResult, TransitFeed } from "@cavmaps/types";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROCESSED = resolve(__dirname, "../../../../data/processed");

export interface GeoJSONFeatureCollection {
  type: "FeatureCollection";
  features: unknown[];
}

export interface DataStore {
  transit?: TransitFeed | null;
  processedDir: string;
  buildings: GeoJSONFeatureCollection;
  roads: GeoJSONFeatureCollection;
  paths: GeoJSONFeatureCollection;
  bike: GeoJSONFeatureCollection;
  parking: GeoJSONFeatureCollection;
  entrances: GeoJSONFeatureCollection;
  pois: GeoJSONFeatureCollection;
  busStops: GeoJSONFeatureCollection;
  busShapes: GeoJSONFeatureCollection;
  busRoutes: BusRoute[];
  searchIndex: SearchResult[];
  manifest: Record<string, unknown> | null;
}

function loadFc(name: string): GeoJSONFeatureCollection {
  const path = resolve(PROCESSED, name);
  if (!existsSync(path)) {
    console.warn(`Missing processed layer: ${name} (run npm run ingest)`);
    return { type: "FeatureCollection", features: [] };
  }
  return JSON.parse(readFileSync(path, "utf8")) as GeoJSONFeatureCollection;
}

function loadJson<T>(name: string, fallback: T): T {
  const path = resolve(PROCESSED, name);
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function loadDataStore(): DataStore {
  return applyTransitSnapshot({
    transit: loadJson<TransitFeed | null>("transit.json", null),
    processedDir: PROCESSED,
    buildings: loadFc("buildings.geojson"),
    roads: loadFc("roads.geojson"),
    paths: loadFc("paths.geojson"),
    bike: loadFc("bike.geojson"),
    parking: loadFc("parking.geojson"),
    entrances: loadFc("entrances.geojson"),
    pois: loadFc("pois.geojson"),
    busStops: loadFc("bus_stops.geojson"),
    busShapes: loadFc("bus_shapes.geojson"),
    busRoutes: loadJson<BusRoute[]>("bus_routes.json", []),
    searchIndex: loadJson<SearchResult[]>("search_index.json", []),
    manifest: loadJson<Record<string, unknown> | null>("manifest.json", null),
  });
}

/** Retired GTFS IDs must not leak back into search from older database imports. */
export function applyTransitSnapshot(store: DataStore): DataStore {
  // Old upsert-only imports retain the synthetic room documents.
  store.searchIndex = store.searchIndex.filter(s =>
    !(s.kind === 'room' && s.subtitle === 'Room (placeholder until UVA indoor data)'));
  // Both file and PostGIS snapshots can predate the OSM importer fix.
  // Main-door flags lost their evidence. Expose unknown, not a positive or a denial.
  for (const feature of store.entrances.features) {
    const { properties: p } = feature as { properties?: Record<string, unknown> };
    if (p?.source === 'osm' && p.entrance === 'main' && p.accessible === true) p.accessible = null;
  }
  const feed=store.transit; if(!feed)return store;
  store.busRoutes=feed.routes;
  store.busStops={type:'FeatureCollection',features:feed.stops.map(s=>({type:'Feature',id:s.id,geometry:s.position,properties:{...s,position:undefined}}))};
  store.busShapes={type:'FeatureCollection',features:feed.shapes.map(s=>{
    const route=feed.routes.find(r=>r.id===s.routeId);
    return {type:'Feature',id:`shape-${s.routeId}-${s.id}`,geometry:{type:'LineString',coordinates:s.coordinates},properties:{routeId:s.routeId,color:route?.color,shortName:route?.shortName,longName:route?.longName}};
  })};
  store.searchIndex=[...store.searchIndex.filter(s=>s.kind!=='bus_route' && s.kind!=='bus_stop'),
    ...feed.stops.map(s=>({id:s.id,kind:'bus_stop' as const,title:s.name,subtitle:'UTS stop',position:s.position,score:1})),
    ...feed.routes.flatMap(r=>{const stop=feed.stops.find(s=>s.routeIds.includes(r.id));return stop?[{id:r.id,kind:'bus_route' as const,title:r.longName,subtitle:`UTS route${r.description?` · ${r.description}`:''}`,position:stop.position,routeId:r.id,score:1}]:[];})];
  return store;
}

import { resolve } from "node:path";
import { existsSync, renameSync } from "node:fs";
import { DATA, PROCESSED, writeJson, readJson } from "./paths.js";
import { UVA_CAMPUS_BOUNDS } from "@cavmaps/types";

const BBOX = `${UVA_CAMPUS_BOUNDS.south},${UVA_CAMPUS_BOUNDS.west},${UVA_CAMPUS_BOUNDS.north},${UVA_CAMPUS_BOUNDS.east}`;

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

interface OsmNode {
  type: "node";
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}

interface OsmWay {
  type: "way";
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
  center?: { lat: number; lon: number };
}

interface OsmRelation {
  type: "relation";
  id: number;
  members?: Array<{ type: string; ref: number; role: string }>;
  tags?: Record<string, string>;
  center?: { lat: number; lon: number };
}

type OsmElement = OsmNode | OsmWay | OsmRelation;

interface OsmResponse {
  elements: OsmElement[];
}

export async function ingestOsm(): Promise<void> {
  const buildingsRaw = resolve(DATA, "osm/buildings.json");
  if (!existsSync(buildingsRaw)) {
    console.log("Fetching buildings from Overpass…");
    await fetchOverpass(
      `[out:json][timeout:90];(way["building"](${BBOX});relation["building"](${BBOX}););out body;>;out skel qt;`,
      buildingsRaw,
    );
  }

  const networkRaw = resolve(DATA, "osm/network.json");
  if (!existsSync(networkRaw)) {
    console.log("Fetching roads / paths / amenities…");
    await fetchOverpass(
      `[out:json][timeout:120];(
        way["highway"](${BBOX});
        node["amenity"="bicycle_parking"](${BBOX});
        node["amenity"="parking"](${BBOX});
        way["amenity"="parking"](${BBOX});
        node["entrance"](${BBOX});
        node["amenity"~"^(library|cafe|restaurant|fast_food|food_court)$"](${BBOX});
      );out body;>;out skel qt;`,
      networkRaw,
    );
  } else {
    console.log("Using cached OSM network extract…");
  }

  const buildingsOsm = readJson<OsmResponse>(buildingsRaw);
  const networkOsm = readJson<OsmResponse>(networkRaw);

  const nodeIndex = indexNodes([
    ...buildingsOsm.elements,
    ...networkOsm.elements,
  ]);

  const buildings = waysToBuildingFeatures(buildingsOsm.elements, nodeIndex);
  const roads = filterHighwayFeatures(networkOsm.elements, nodeIndex, "drive");
  const paths = filterHighwayFeatures(networkOsm.elements, nodeIndex, "walk");
  const bike = filterHighwayFeatures(networkOsm.elements, nodeIndex, "bike");
  const parking = parkingFeatures(networkOsm.elements, nodeIndex);
  const entrances = entranceFeatures(networkOsm.elements);
  const pois = await withLandmarks(poiFeatures(networkOsm.elements), buildings);

  writeJson(resolve(PROCESSED, "buildings.geojson"), {
    type: "FeatureCollection",
    features: buildings,
  });
  writeJson(resolve(PROCESSED, "roads.geojson"), {
    type: "FeatureCollection",
    features: roads,
  });
  writeJson(resolve(PROCESSED, "paths.geojson"), {
    type: "FeatureCollection",
    features: paths,
  });
  writeJson(resolve(PROCESSED, "bike.geojson"), {
    type: "FeatureCollection",
    features: bike,
  });
  writeJson(resolve(PROCESSED, "parking.geojson"), {
    type: "FeatureCollection",
    features: parking,
  });
  writeJson(resolve(PROCESSED, "entrances.geojson"), {
    type: "FeatureCollection",
    features: entrances,
  });
  writeJson(resolve(PROCESSED, "pois.geojson"), {
    type: "FeatureCollection",
    features: pois,
  });

  console.log(
    `OSM: ${buildings.length} buildings, ${roads.length} roads, ${paths.length} paths, ${bike.length} bike, ${parking.length} parking, ${entrances.length} entrances, ${pois.length} POIs`,
  );
}

async function fetchOverpass(query: string, outPath: string): Promise<void> {
  let lastError: Error | null = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          Accept: "application/json",
          "User-Agent": "CavMaps/0.1 (UVA campus navigation)",
        },
        body: new URLSearchParams({ data: query }).toString(),
      });
      if (!res.ok) {
        lastError = new Error(`${endpoint} → ${res.status}`);
        continue;
      }
      const json = JSON.parse(await res.text());
      writeJson(outPath, json);
      return;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  // curl fallback (some Node fetch environments get HTTP 406 from Overpass)
  try {
    const { execFileSync } = await import("node:child_process");
    const { writeFileSync, readFileSync, unlinkSync, mkdirSync } =
      await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const queryFile = join(tmpdir(), `cavmaps-overpass-${Date.now()}.ql`);
    writeFileSync(queryFile, query);
    mkdirSync(dirname(outPath), { recursive: true });
    execFileSync(
      "curl",
      [
        "-sL",
        "-o",
        outPath,
        "-A",
        "CavMaps/0.1",
        "--data-urlencode",
        `data@${queryFile}`,
        OVERPASS_ENDPOINTS[0]!,
      ],
      { stdio: "pipe" },
    );
    unlinkSync(queryFile);
    JSON.parse(readFileSync(outPath, "utf8"));
    return;
  } catch (err) {
    lastError = err instanceof Error ? err : new Error(String(err));
  }

  throw lastError ?? new Error("Overpass request failed");
}

function indexNodes(elements: OsmElement[]): Map<number, OsmNode> {
  const map = new Map<number, OsmNode>();
  for (const el of elements) {
    if (el.type === "node") map.set(el.id, el);
  }
  return map;
}

function wayCoords(
  way: OsmWay,
  nodes: Map<number, OsmNode>,
): [number, number][] | null {
  const coords: [number, number][] = [];
  for (const id of way.nodes ?? []) {
    const n = nodes.get(id);
    if (!n) return null;
    coords.push([n.lon, n.lat]);
  }
  return coords.length >= 2 ? coords : null;
}

function centroid(coords: [number, number][]): [number, number] {
  let x = 0;
  let y = 0;
  for (const [lon, lat] of coords) {
    x += lon;
    y += lat;
  }
  return [x / coords.length, y / coords.length];
}

function slug(name: string, id: number): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `bldg-${base || "unnamed"}-${id}`;
}

const KNOWN_ABBREVS: Record<string, string> = {
  "Rice Hall": "RICE",
  "Olsson Hall": "OLS",
  "New Cabell Hall": "NCH",
  "Old Cabell Hall": "OCH",
  "Clark Hall": "CLK",
  "Gilmer Hall": "GIL",
  "Memorial Gymnasium": "MEM",
  "The Rotunda": "ROT",
  "Alderman Library": "ALD",
  "Shannon Library": "SHA",
  "Thornton Hall": "THN",
  "Wilson Hall": "WIL",
  "Monroe Hall": "MON",
  "Ruffner Hall": "RUF",
  "Dell 1": "DELL1",
  "Dell 2": "DELL2",
};

function waysToBuildingFeatures(
  elements: OsmElement[],
  nodes: Map<number, OsmNode>,
) {
  const features = [];
  for (const el of elements) {
    if (el.type !== "way" || !el.tags?.building) continue;
    const coords = wayCoords(el, nodes);
    if (!coords) continue;
    const ring = [...coords];
    if (
      ring[0]![0] !== ring[ring.length - 1]![0] ||
      ring[0]![1] !== ring[ring.length - 1]![1]
    ) {
      ring.push(ring[0]!);
    }
    const name = el.tags.name;
    if (!name) continue; // Phase 1: named buildings only for search/POI clarity
    const c = centroid(coords);
    const abbrev =
      el.tags.short_name ||
      el.tags.ref ||
      KNOWN_ABBREVS[name] ||
      undefined;
    features.push({
      type: "Feature",
      id: slug(name, el.id),
      geometry: { type: "Polygon", coordinates: [ring] },
      properties: {
        id: slug(name, el.id),
        osmId: `way/${el.id}`,
        name,
        shortName: el.tags.short_name,
        abbreviation: abbrev,
        aliases: abbrev ? [abbrev] : [],
        address: el.tags["addr:full"] || buildAddress(el.tags),
        centroid: { type: "Point", coordinates: c },
        wheelchair: el.tags.wheelchair ?? "unknown",
        source: "osm",
        building: el.tags.building,
      },
    });
  }
  return features;
}

function buildAddress(tags: Record<string, string>): string | undefined {
  const num = tags["addr:housenumber"];
  const street = tags["addr:street"];
  if (num && street) return `${num} ${street}`;
  return street;
}

type ModeFilter = "walk" | "bike" | "drive";

const DRIVE = new Set([
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "service",
  "living_street",
]);
const WALK = new Set([
  "footway",
  "path",
  "pedestrian",
  "steps",
  "corridor",
  "crossing",
  "living_street",
  "residential",
  "service",
  "tertiary",
  "secondary",
  "primary",
  "unclassified",
]);
const BIKE = new Set([
  "footway",
  "pedestrian",
  "crossing",
  "cycleway",
  "path",
  "residential",
  "tertiary",
  "secondary",
  "primary",
  "unclassified",
  "service",
  "living_street",
]);

function filterHighwayFeatures(
  elements: OsmElement[],
  nodes: Map<number, OsmNode>,
  mode: ModeFilter,
) {
  const features = [];
  for (const el of elements) {
    if (el.type !== "way" || !el.tags?.highway) continue;
    const hw = el.tags.highway;
    if (mode === "drive" && !DRIVE.has(hw)) continue;
    if (mode === "walk" && !WALK.has(hw)) continue;
    if (mode === "bike") {
      if (!BIKE.has(hw)) continue;
      if (el.tags.bicycle === "no") continue;
      if (hw === "steps") continue;
      if (el.tags.indoor === "yes") continue;
    }
    if (mode === "walk" && el.tags.foot === "no") continue;
    if (mode === "drive" && (hw === "footway" || hw === "path" || hw === "steps"))
      continue;

    const coords = wayCoords(el, nodes);
    if (!coords) continue;
    features.push({
      type: "Feature",
      id: `way/${el.id}`,
      geometry: { type: "LineString", coordinates: coords },
      properties: {
        osmId: `way/${el.id}`,
        highway: hw,
        name: el.tags.name || el.tags.official_name || el.tags.short_name || el.tags.ref,
        footway: el.tags.footway,
        indoor: el.tags.indoor,
        wheelchair: el.tags.wheelchair,
        barrier: el.tags.barrier,
        oneWay: el.tags.oneway === "yes",
        oneway: el.tags.oneway ?? (el.tags.junction === "roundabout" ? "yes" : "no"),
        "oneway:bicycle": el.tags["oneway:bicycle"],
        access: el.tags.access,
        vehicle: el.tags.vehicle,
        motor_vehicle: el.tags.motor_vehicle,
        motorcar: el.tags.motorcar,
        surface: el.tags.surface,
        stairs: hw === "steps",
        bicycle: el.tags.bicycle,
        foot: el.tags.foot,
        mode,
      },
    });
  }
  return features;
}

function parkingFeatures(
  elements: OsmElement[],
  nodes: Map<number, OsmNode>,
) {
  const features = [];
  for (const el of elements) {
    if (el.type === "node" && el.tags?.amenity === "parking") {
      features.push({
        type: "Feature",
        id: `node/${el.id}`,
        geometry: { type: "Point", coordinates: [el.lon, el.lat] },
        properties: {
          id: `parking-node-${el.id}`,
          name: el.tags.name || "Parking",
          kind: "lot",
          source: "osm",
        },
      });
    }
    if (el.type === "way" && el.tags?.amenity === "parking") {
      const coords = wayCoords(el, nodes);
      if (!coords) continue;
      const ring = [...coords];
      if (
        ring[0]![0] !== ring[ring.length - 1]![0] ||
        ring[0]![1] !== ring[ring.length - 1]![1]
      ) {
        ring.push(ring[0]!);
      }
      features.push({
        type: "Feature",
        id: `way/${el.id}`,
        geometry: { type: "Polygon", coordinates: [ring] },
        properties: {
          id: `parking-way-${el.id}`,
          name: el.tags.name || "Parking",
          kind: el.tags.parking === "multi-storey" ? "garage" : "lot",
          source: "osm",
        },
      });
    }
    if (el.type === "node" && el.tags?.amenity === "bicycle_parking") {
      features.push({
        type: "Feature",
        id: `node/${el.id}`,
        geometry: { type: "Point", coordinates: [el.lon, el.lat] },
        properties: {
          id: `bike-parking-${el.id}`,
          name: el.tags.name || "Bike parking",
          kind: "bike",
          source: "osm",
        },
      });
    }
  }
  return features;
}

function entranceFeatures(elements: OsmElement[]) {
  const features = [];
  for (const el of elements) {
    if (el.type !== "node" || !el.tags?.entrance) continue;
    features.push({
      type: "Feature",
      id: `entrance-${el.id}`,
      geometry: { type: "Point", coordinates: [el.lon, el.lat] },
      properties: {
        id: `entrance-${el.id}`,
        entrance: el.tags.entrance,
        accessible: el.tags.wheelchair === "yes",
        name: el.tags.name,
        source: "osm",
      },
    });
  }
  return features;
}

function poiFeatures(elements: OsmElement[]) {
  const features = [];
  for (const el of elements) {
    if (el.type !== "node" || !el.tags) continue;
    const amenity = el.tags.amenity;
    if (!amenity) continue;
    if (
      !["library", "cafe", "restaurant", "fast_food", "food_court"].includes(
        amenity,
      )
    )
      continue;
    if (!el.tags.name) continue;
    features.push({
      type: "Feature",
      id: `poi-${el.id}`,
      geometry: { type: "Point", coordinates: [el.lon, el.lat] },
      properties: {
        id: `poi-${el.id}`,
        name: el.tags.name,
        kind: amenity === "library" ? "library" : "dining",
        source: "osm",
      },
    });
  }
  return features;
}

// Reviewed campus features. OSM node positions and way/relation bounding-box
// centers are search pins only, never building footprints or entrances.
const campusIds = new Set([
  "node-11896888529", "node-2105949495", "node-585530878",
  "way-242316963", "way-339379987", "way-737101352", "way-264232089",
  "way-240399780", "way-240430245", "way-539335393", "way-975849541",
  "way-44528271", "way-1305419428", "way-1341880115",
  "relation-4866579", "relation-330904", "relation-4167951", "relation-4218706",
  "relation-14011230", "relation-15550258", "relation-17833317",
]);
type NamedFeature = { properties: { name: string } };
type Poi = ReturnType<typeof poiFeatures>[number];

export function landmarkFeatures(elements: OsmElement[], existing: NamedFeature[]) {
  const names = new Set(existing.map(f => f.properties.name.trim().toLowerCase()));
  const result: Poi[] = [];
  const { west, east, south, north } = UVA_CAMPUS_BOUNDS;
  for (const el of elements) {
    const key = `${el.type}-${el.id}`;
    const name = el.tags?.name?.trim();
    const p = el.type === "node" ? el : el.center;
    if (!campusIds.has(key) || !name || !p || names.has(name.toLowerCase())) continue;
    if (!(p.lon >= west && p.lon <= east && p.lat >= south && p.lat <= north)) continue;
    names.add(name.toLowerCase());
    const id = `landmark-${key}`;
    result.push({ type: "Feature", id, geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      properties: { id, name, kind: "landmark", source: "osm" } });
  }
  return result;
}

async function withLandmarks(pois: Poi[], buildings: NamedFeature[], refresh = false) {
  const cache = resolve(DATA, "osm/landmarks.json");
  const file = refresh || !existsSync(cache) ? cache + ".tmp" : cache;
  if (file !== cache) {
    await fetchOverpass(`[out:json][timeout:60];(nwr["name"]["leisure"~"^(stadium|sports_centre|park|garden)$"](${BBOX});
      nwr["name"]["amenity"~"^(theatre|arts_centre|library|stadium)$"](${BBOX});
      nwr["name"]["historic"~"^(memorial|monument)$"](${BBOX});
      nwr["name"]["tourism"~"^(museum|attraction)$"](${BBOX});
      rel["name"]["type"="multipolygon"]["building"~"^(university|stadium)$"](${BBOX});
      nwr["name"~"^(The Lawn|The Corner|The Dell|Scott Stadium|Madison Bowl|The Rotunda|Beta Bridge)$",i](${BBOX}););out center;`, file);
  }
  const snapshot = readJson<OsmResponse & { remark?: string }>(file);
  const landmarks = landmarkFeatures(snapshot.elements, [...buildings, ...pois]);
  if (snapshot.remark || !landmarks.some(f => f.id === "landmark-way-242316963" && f.properties.name === "Scott Stadium")) {
    throw new Error("Incomplete OSM landmark snapshot. Retry with --refresh.");
  }
  if (file !== cache) renameSync(file, cache);
  return [...pois, ...landmarks];
}

export async function refreshLandmarks(refresh: boolean) {
  const file = resolve(PROCESSED, "pois.geojson");
  const pois = readJson<{ features: Poi[] }>(file);
  const buildings = readJson<{ features: NamedFeature[] }>(resolve(PROCESSED, "buildings.geojson"));
  pois.features = await withLandmarks(pois.features.filter(p => !p.properties.id.startsWith("landmark-")), buildings.features, refresh);
  writeJson(file, pois);
}

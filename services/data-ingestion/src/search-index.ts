import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { PROCESSED, writeJson } from "./paths.js";
import type { SearchResult } from "@cavmaps/types";

interface FC {
  type: "FeatureCollection";
  features: Array<{
    id?: string | number;
    geometry: { type: string; coordinates: number[] | number[][] | number[][][] };
    properties: Record<string, unknown>;
  }>;
}

function loadFc(name: string): FC {
  const path = resolve(PROCESSED, name);
  if (!existsSync(path)) return { type: "FeatureCollection", features: [] };
  return JSON.parse(readFileSync(path, "utf8")) as FC;
}

function pointFromFeature(f: FC["features"][0]): [number, number] | null {
  if (f.geometry.type === "Point") {
    const c = f.geometry.coordinates as number[];
    return [c[0]!, c[1]!];
  }
  if (f.geometry.type === "Polygon") {
    const ring = (f.geometry.coordinates as number[][][])[0] ?? [];
    if (!ring.length) return null;
    let x = 0;
    let y = 0;
    for (const [lon, lat] of ring) {
      x += lon!;
      y += lat!;
    }
    return [x / ring.length, y / ring.length];
  }
  const centroid = f.properties.centroid as
    | { coordinates: [number, number] }
    | undefined;
  return centroid?.coordinates ?? null;
}

export function buildSearchIndex(): void {
  const results: SearchResult[] = [];

  const buildings = loadFc("buildings.geojson");
  for (const f of buildings.features) {
    const pos = pointFromFeature(f);
    if (!pos) continue;
    const name = String(f.properties.name ?? "");
    const abbr = f.properties.abbreviation
      ? String(f.properties.abbreviation)
      : undefined;
    results.push({
      id: String(f.properties.id),
      kind: "building",
      title: name,
      subtitle: f.properties.address
        ? String(f.properties.address)
        : abbr
          ? `Building · ${abbr}`
          : "Building",
      score: 1,
      position: { type: "Point", coordinates: pos },
      buildingId: String(f.properties.id),
    });
  }

  // Placeholder room index for a few well-known buildings (replace with UVA GES space data).
  const roomPlaceholders: Array<{
    buildingName: string;
    rooms: string[];
  }> = [
    { buildingName: "Rice Hall", rooms: ["001", "120", "130", "340", "504"] },
    { buildingName: "Olsson Hall", rooms: ["001", "009", "120", "228"] },
    { buildingName: "New Cabell Hall", rooms: ["132", "168", "209", "323"] },
    { buildingName: "Clark Hall", rooms: ["101", "204", "305"] },
  ];

  for (const placeholder of roomPlaceholders) {
    const building = results.find(
      (r) =>
        r.kind === "building" &&
        r.title.toLowerCase() === placeholder.buildingName.toLowerCase(),
    );
    if (!building) continue;
    for (const number of placeholder.rooms) {
      results.push({
        id: `${building.id}-room-${number}`,
        kind: "room",
        title: `${building.title} — Room ${number}`,
        subtitle: "Room (placeholder until UVA indoor data)",
        score: 1,
        position: building.position,
        buildingId: building.buildingId,
        roomNumber: number,
      });
    }
  }

  const stops = loadFc("bus_stops.geojson");
  for (const f of stops.features) {
    const pos = pointFromFeature(f);
    if (!pos) continue;
    results.push({
      id: String(f.properties.id),
      kind: "bus_stop",
      title: String(f.properties.name),
      subtitle: f.properties.code
        ? `Bus stop · ${f.properties.code}`
        : "Bus stop",
      score: 1,
      position: { type: "Point", coordinates: pos },
    });
  }

  const routesPath = resolve(PROCESSED, "bus_routes.json");
  if (existsSync(routesPath)) {
    const routes = JSON.parse(readFileSync(routesPath, "utf8")) as Array<{
      id: string;
      shortName: string;
      longName: string;
    }>;
    // Use campus center for route search hits; map focuses on route geometry separately.
    for (const r of routes) {
      results.push({
        id: r.id,
        kind: "bus_route",
        title: r.shortName || r.longName,
        subtitle: r.longName && r.longName !== r.shortName ? r.longName : "UTS route",
        score: 1,
        position: { type: "Point", coordinates: [-78.508, 38.036] },
        routeId: r.id,
      });
    }
  }

  const pois = loadFc("pois.geojson");
  for (const f of pois.features) {
    const pos = pointFromFeature(f);
    if (!pos) continue;
    results.push({
      id: String(f.properties.id),
      kind: (f.properties.kind as SearchResult["kind"]) || "poi",
      title: String(f.properties.name),
      subtitle: String(f.properties.kind ?? "POI"),
      score: 1,
      position: { type: "Point", coordinates: pos },
    });
  }

  const parking = loadFc("parking.geojson");
  for (const f of parking.features) {
    const pos = pointFromFeature(f);
    if (!pos) continue;
    results.push({
      id: String(f.properties.id ?? f.id),
      kind: "parking",
      title: String(f.properties.name ?? "Parking"),
      subtitle: String(f.properties.kind ?? "parking"),
      score: 1,
      position: { type: "Point", coordinates: pos },
    });
  }

  writeJson(resolve(PROCESSED, "search_index.json"), results);
  console.log(`Search index: ${results.length} documents`);
}

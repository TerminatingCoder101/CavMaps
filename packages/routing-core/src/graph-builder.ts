import type { TravelMode } from "@cavmaps/types";
import {
  addEdge,
  addNode,
  createEmptyGraph,
  haversineMeters,
  type RoutingGraph,
} from "./index.js";

export interface PathFeatureProps {
  highway?: string;
  name?: string;
  stairs?: boolean;
  oneWay?: boolean;
  oneway?: string;
  access?: string;
  vehicle?: string;
  motor_vehicle?: string;
  motorcar?: string;
  foot?: string;
  bicycle?: string;
  mode?: string;
}

export interface LineFeature {
  type: "Feature";
  id?: string | number;
  geometry: {
    type: "LineString";
    coordinates: number[][];
  };
  properties?: PathFeatureProps & Record<string, unknown>;
}

const WALK_SPEED: Record<string, number> = {
  footway: 1.4,
  path: 1.35,
  pedestrian: 1.4,
  steps: 0.65,
  corridor: 1.3,
  crossing: 1.25,
  living_street: 1.3,
  residential: 1.25,
  service: 1.2,
  tertiary: 1.15,
  secondary: 1.1,
  primary: 1.05,
  unclassified: 1.2,
};

/** Snap lon/lat to ~1.1 m grid so adjacent ways share nodes. */
function snapKey(lon: number, lat: number): string {
  return `${lon.toFixed(5)},${lat.toFixed(5)}`;
}

function nodeIdFromKey(key: string): string {
  return `n:${key}`;
}

function walkSpeed(highway: string, stairs: boolean): number {
  if (stairs || highway === "steps") return WALK_SPEED.steps!;
  return WALK_SPEED[highway] ?? 1.2;
}

/**
 * Build a mode-specific routing graph from OSM-derived LineStrings.
 * Campus bike policy allows outdoor sidewalks unless explicitly restricted.
 */
export function buildModeGraph(features: LineFeature[], mode: "walk" | "bike" | "drive" = "walk"): {
  graph: RoutingGraph;
  stats: { nodes: number; edges: number; features: number };
} {
  const graph = createEmptyGraph();
  const seenNodes = new Set<string>();
  let edgeCount = 0;
  let usedFeatures = 0;

  for (const feature of features) {
    if (feature.geometry?.type !== "LineString") continue;
    const coords = feature.geometry.coordinates;
    if (!coords || coords.length < 2) continue;

    const props = feature.properties ?? {};
    const highway = String(props.highway ?? "path");
    const denied = (value: unknown) => value === "no" || value === "private";
    const permission = mode === "walk" ? props.foot : mode === "bike" ? props.bicycle : (props.motorcar ?? props.motor_vehicle);
    if (denied(permission) || (permission == null && denied(props.access))) continue;
    if (mode !== "walk" && permission == null && denied(props.vehicle)) continue;
    if (mode === "bike" && (props.bicycle === "dismount" || highway === "steps" || props.stairs)) continue;
    if (mode === "bike" && (highway === "corridor" || props.indoor === "yes")) continue;

    const stairs = Boolean(props.stairs) || highway === "steps";
    const speed = mode === "walk" ? walkSpeed(highway, stairs) : mode === "bike" ? 4.2 : ({ primary:13.9, secondary:11.1, tertiary:9.7, residential:8.3, service:4.2, living_street:2.8 }[highway] ?? 8.3);
    const oneWay = props.oneway ?? (props.oneWay ? "yes" : "no");
    const directional = mode !== "walk" && !(mode === "bike" && props["oneway:bicycle"] === "no") && ["yes", "1", "true", "-1"].includes(oneWay);
    const name = props.name ? String(props.name) : undefined;
    const osmId = feature.id != null ? String(feature.id) : `f-${usedFeatures}`;

    usedFeatures += 1;

    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i]!;
      const b = coords[i + 1]!;
      const lon1 = a[0]!;
      const lat1 = a[1]!;
      const lon2 = b[0]!;
      const lat2 = b[1]!;

      const key1 = snapKey(lon1, lat1);
      const key2 = snapKey(lon2, lat2);
      if (key1 === key2) continue;

      const id1 = nodeIdFromKey(key1);
      const id2 = nodeIdFromKey(key2);

      if (!seenNodes.has(id1)) {
        seenNodes.add(id1);
        const [slon, slat] = key1.split(",").map(Number) as [number, number];
        addNode(graph, { id: id1, lon: slon, lat: slat, kind: "junction" });
      }
      if (!seenNodes.has(id2)) {
        seenNodes.add(id2);
        const [slon, slat] = key2.split(",").map(Number) as [number, number];
        addNode(graph, { id: id2, lon: slon, lat: slat, kind: "junction" });
      }

      const n1 = graph.nodes.get(id1)!;
      const n2 = graph.nodes.get(id2)!;
      const distanceMeters = haversineMeters(n1.lon, n1.lat, n2.lon, n2.lat);
      if (distanceMeters < 0.3) continue;

      const baseTravelTimeSeconds = distanceMeters / speed;
      addEdge(graph, {
        id: `${mode}:${osmId}:${i}`,
        from: directional && oneWay === "-1" ? id2 : id1,
        to: directional && oneWay === "-1" ? id1 : id2,
        distanceMeters,
        baseTravelTimeSeconds,
        mode: mode satisfies TravelMode,
        bidirectional: !directional,
        hasStairs: stairs,
        hasElevator: false,
        accessible: !stairs && props.wheelchair !== "no" && props.wheelchair !== "limited"
          && props.indoor !== "yes" && !props.barrier && props.accessible !== false,
        attributes: {
          roadType: highway,
          oneWay: Boolean(props.oneWay),
          ...(name ? { name } : {}),
          ...(typeof props.surface === "string" ? { surface: props.surface } : {}),
          ...(typeof props.footway === "string" ? { pathKind: props.footway } : {}),
        },
      });
      edgeCount += 1;
    }
  }

  return {
    graph,
    stats: {
      nodes: graph.nodes.size,
      edges: edgeCount,
      features: usedFeatures,
    },
  };
}

export function buildWalkGraph(features: LineFeature[]) {
  return buildModeGraph(features, "walk");
}

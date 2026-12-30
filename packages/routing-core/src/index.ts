import type { TravelMode } from "@cavmaps/types";

/** Mode-agnostic routing graph — built from PostGIS / GeoJSON, consumed by A*. */

export interface GraphNode {
  id: string;
  lon: number;
  lat: number;
  kind: "junction" | "entrance" | "elevator" | "room" | "stop" | "parking";
  refId?: string;
}

export interface GraphEdgeAttributes {
  name?: string;
  pathKind?: string;
  roadType?: string;
  surface?: string;
  slope?: number;
  trafficMultiplier?: number;
  constructionClosed?: boolean;
  oneWay?: boolean;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  distanceMeters: number;
  /** Seconds under free-flow / base conditions. */
  baseTravelTimeSeconds: number;
  mode: TravelMode | "indoor";
  bidirectional: boolean;
  hasStairs: boolean;
  hasElevator: boolean;
  accessible: boolean;
  attributes?: GraphEdgeAttributes;
}

export interface RoutingGraph {
  nodes: Map<string, GraphNode>;
  /** Adjacency: nodeId -> outgoing edges */
  outgoing: Map<string, GraphEdge[]>;
}

export interface PathConstraints {
  mode: TravelMode;
  objective?: "fastest" | "shortest";
  penalizedSegments?: Set<string>;
  isBlocked?: (from: number[], to: number[], mode: TravelMode) => boolean;
  avoidStairs?: boolean;
  wheelchair?: boolean;
  /** Effective travel time = base * multiplier; closed edges are skipped. */
  applyTraffic?: boolean;
  applyConstruction?: boolean;
}

export interface PathResult {
  nodeIds: string[];
  edgeIds: string[];
  distanceMeters: number;
  durationSeconds: number;
}

export function createEmptyGraph(): RoutingGraph {
  return { nodes: new Map(), outgoing: new Map() };
}

export function addNode(graph: RoutingGraph, node: GraphNode): void {
  graph.nodes.set(node.id, node);
  if (!graph.outgoing.has(node.id)) {
    graph.outgoing.set(node.id, []);
  }
}

export function addEdge(graph: RoutingGraph, edge: GraphEdge): void {
  if (!graph.outgoing.has(edge.from)) graph.outgoing.set(edge.from, []);
  graph.outgoing.get(edge.from)!.push(edge);

  if (edge.bidirectional) {
    const reverse: GraphEdge = {
      ...edge,
      id: `${edge.id}__rev`,
      from: edge.to,
      to: edge.from,
    };
    if (!graph.outgoing.has(reverse.from)) graph.outgoing.set(reverse.from, []);
    graph.outgoing.get(reverse.from)!.push(reverse);
  }
}

function edgeAllowed(edge: GraphEdge, constraints: PathConstraints): boolean {
  if (edge.mode !== constraints.mode && !(constraints.mode === "walk" && edge.mode === "indoor") && !(constraints.mode === "bike" && edge.mode === "walk")) {
    return false;
  }
  if (constraints.applyConstruction && edge.attributes?.constructionClosed) {
    return false;
  }
  if (constraints.avoidStairs && edge.hasStairs) return false;
  if (constraints.wheelchair) {
    if (!edge.accessible || edge.hasStairs) return false;
  }
  return true;
}

function edgeCost(edge: GraphEdge, constraints: PathConstraints): number {
  const multiplier =
    constraints.applyTraffic && edge.attributes?.trafficMultiplier
      ? edge.attributes.trafficMultiplier
      : 1;
  return edge.baseTravelTimeSeconds * multiplier;
}

function heuristic(a: GraphNode, b: GraphNode, walkSpeedMps = 1.4): number {
  const d = haversineMeters(a.lon, a.lat, b.lon, b.lat);
  return d / walkSpeedMps;
}

export function haversineMeters(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLon / 2);
  const h =
    s1 * s1 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * s2 * s2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * A* shortest path on the campus routing graph.
 * Phase 2+ will wire real pedestrian/bike/drive graphs; Phase 1 ships the engine stub.
 */
export function aStar(
  graph: RoutingGraph,
  startId: string,
  goalId: string,
  constraints: PathConstraints,
): PathResult | null {
  const start = graph.nodes.get(startId);
  const goal = graph.nodes.get(goalId);
  if (!start || !goal) return null;

  const maxSpeed = constraints.mode === "bike" ? 4.2 : constraints.mode === "drive" ? 13.9 : 1.4;
  const estimate = (a: GraphNode, b: GraphNode) => constraints.objective === "shortest" ? haversineMeters(a.lon,a.lat,b.lon,b.lat) : heuristic(a,b,maxSpeed);
  const open = new Set<string>([startId]);
  const cameFrom = new Map<string, { nodeId: string; edgeId: string }>();
  const gScore = new Map<string, number>([[startId, 0]]);
  const fScore = new Map<string, number>([[startId, estimate(start, goal)]]);
  const timeScore = new Map<string, number>([[startId, 0]]);
  const distScore = new Map<string, number>([[startId, 0]]);

  while (open.size > 0) {
    let current: string | null = null;
    let bestF = Infinity;
    for (const id of open) {
      const f = fScore.get(id) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        current = id;
      }
    }
    if (!current) break;
    if (current === goalId) {
      return reconstruct(cameFrom, distScore, timeScore, current);
    }
    open.delete(current);

    const edges = graph.outgoing.get(current) ?? [];
    for (const edge of edges) {
      if (!edgeAllowed(edge, constraints)) continue;
      const from=graph.nodes.get(edge.from)!, to=graph.nodes.get(edge.to)!;
      if(constraints.isBlocked?.([from.lon,from.lat],[to.lon,to.lat],edge.mode === "indoor" ? "walk" : edge.mode)) continue;
      const time = edgeCost(edge, constraints);
      const cost = constraints.objective === "shortest" ? edge.distanceMeters : time;
      const penalty = constraints.penalizedSegments?.has(`${edge.from}>${edge.to}`) ? 3 : 1;
      const tentative = (gScore.get(current) ?? Infinity) + cost * penalty;
      if (tentative < (gScore.get(edge.to) ?? Infinity)) {
        cameFrom.set(edge.to, { nodeId: current, edgeId: edge.id });
        gScore.set(edge.to, tentative);
        timeScore.set(edge.to, (timeScore.get(current) ?? 0) + time);
        distScore.set(
          edge.to,
          (distScore.get(current) ?? 0) + edge.distanceMeters,
        );
        const neighbor = graph.nodes.get(edge.to);
        if (!neighbor) continue;
        fScore.set(edge.to, tentative + estimate(neighbor, goal));
        open.add(edge.to);
      }
    }
  }

  return null;
}

function reconstruct(
  cameFrom: Map<string, { nodeId: string; edgeId: string }>,
  distScore: Map<string, number>,
  gScore: Map<string, number>,
  current: string,
): PathResult {
  const nodeIds = [current];
  const edgeIds: string[] = [];
  while (cameFrom.has(current)) {
    const prev = cameFrom.get(current)!;
    edgeIds.push(prev.edgeId);
    current = prev.nodeId;
    nodeIds.push(current);
  }
  nodeIds.reverse();
  edgeIds.reverse();
  return {
    nodeIds,
    edgeIds,
    distanceMeters: distScore.get(nodeIds[nodeIds.length - 1]!) ?? 0,
    durationSeconds: gScore.get(nodeIds[nodeIds.length - 1]!) ?? 0,
  };
}

/** Find nearest graph node to a lon/lat (linear scan — fine until graph is huge). */
export function nearestNode(
  graph: RoutingGraph,
  lon: number,
  lat: number,
  maxMeters = 250,
): GraphNode | null {
  let best: GraphNode | null = null;
  let bestD = maxMeters;
  for (const node of graph.nodes.values()) {
    const d = haversineMeters(lon, lat, node.lon, node.lat);
    if (d < bestD) {
      bestD = d;
      best = node;
    }
  }
  return best;
}

export { buildWalkGraph, buildModeGraph } from "./graph-builder.js";
export type { LineFeature, PathFeatureProps } from "./graph-builder.js";
export { NodeSpatialIndex } from "./spatial-index.js";
export {
  pathToWalkInstructions,
  formatDuration,
  formatDistance,
} from "./instructions.js";

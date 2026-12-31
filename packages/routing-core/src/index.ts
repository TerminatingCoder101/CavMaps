import { Frontier } from "./frontier.js";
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
  edgeFilter?: (edge: GraphEdge) => boolean;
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
  if (constraints.edgeFilter && !constraints.edgeFilter(edge)) return false;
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
 */
export function aStar(
  graph: RoutingGraph,
  startId: string,
  goalId: string,
  constraints: PathConstraints,
): PathResult | null {
  return pathsToGoals(graph, startId, [goalId], constraints).get(goalId) ?? null;
}

/**
 * Share one traversal across nearby road destinations. Distance to the first
 * target is a consistent potential for every edge at the mode's speed bound.
 * For any other target, subtracting that target's potential is a constant
 * shift of all priorities, so its first pop also settles the optimal cost.
 */
export function pathsToGoals(graph: RoutingGraph, startId: string, goalIds: string[], constraints: PathConstraints) {
  return search(graph, [startId], goalIds, constraints, false);
}

/** Multi-source A* with distance to the nearest goal as an admissible bound. */
export function closestPath(graph: RoutingGraph, starts: string[], goals: string[], constraints: PathConstraints) {
  return search(graph, starts, goals, constraints, true).values().next().value;
}

function search(graph: RoutingGraph, starts: string[], goalIds: string[], constraints: PathConstraints, firstOnly: boolean) {
  const results = new Map<string, PathResult>();
  const remaining = new Set(goalIds.filter(id => graph.nodes.has(id)));
  const goal = graph.nodes.get(remaining.values().next().value ?? "");
  if (!goal) return results;
  const maxSpeed = constraints.mode === "bike" ? 4.2 : constraints.mode === "drive" ? 13.9 : 1.4;
  const estimate = (a: GraphNode, b: GraphNode) => constraints.objective === "shortest" ? haversineMeters(a.lon,a.lat,b.lon,b.lat) : heuristic(a,b,maxSpeed);
  const open = new Frontier();
  const targets = firstOnly ? [...remaining].map(id => graph.nodes.get(id)!) : [];
  function lowerBound(node: GraphNode) {
    if (!firstOnly) return estimate(node, goal!);
    let min = Infinity;
    for (const target of targets) min = Math.min(min,estimate(node,target));
    return min;
  }
  const scores = new Map<string, { cost: number; distance: number; time: number; via?: GraphEdge }>();
  for (const startId of starts) {
    const node = graph.nodes.get(startId);
    if (!node) continue;
    scores.set(startId, { cost: 0, distance: 0, time: 0 });
    open.offer(startId, firstOnly ? lowerBound(node) : 0);
  }

  for (;;) {
    const current = open.pop();
    if (current === undefined) return results;
    const score = scores.get(current)!;
    if (remaining.delete(current)) {
      const nodeIds = [current], edgeIds: string[] = [];
      for (let edge = score.via; edge; edge = scores.get(edge.from)!.via) {
        edgeIds.push(edge.id);
        nodeIds.push(edge.from);
      }
      results.set(current, { nodeIds: nodeIds.reverse(), edgeIds: edgeIds.reverse(),
        distanceMeters: score.distance, durationSeconds: score.time });
      if (firstOnly || !remaining.size) return results;
    }

    const edges = graph.outgoing.get(current) ?? [];
    for (const edge of edges) {
      if (!edgeAllowed(edge, constraints)) continue;
      const time = edgeCost(edge, constraints);
      const cost = constraints.objective === "shortest" ? edge.distanceMeters : time;
      const penalty = constraints.penalizedSegments?.has(`${edge.from}>${edge.to}`) ? 3 : 1;
      const tentative = score.cost + cost * penalty;
      if (tentative >= (scores.get(edge.to)?.cost ?? Infinity)) continue;
      const neighbor = graph.nodes.get(edge.to);
      if (!neighbor) continue;
      if (constraints.isBlocked) {
        const from = graph.nodes.get(current)!;
        if (constraints.isBlocked([from.lon,from.lat], [neighbor.lon,neighbor.lat],
            edge.mode === "indoor" ? "walk" : edge.mode)) continue;
      }
      scores.set(edge.to, { cost: tentative, distance: score.distance + edge.distanceMeters,
        time: score.time + time, via: edge });
      open.offer(edge.to, tentative + lowerBound(neighbor));
    }
  }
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

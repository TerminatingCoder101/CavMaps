import type { GeoPoint, RouteOption, RouteStep } from "@cavmaps/types";
import {
  aStar, buildModeGraph, haversineMeters, NodeSpatialIndex,
  pathToWalkInstructions,
  type GraphNode, type LineFeature, type PathResult, type RoutingGraph, type PathConstraints,
} from "@cavmaps/routing-core";
import { penalizeRoute, rankRoutes } from "./alternatives.js";
import type { DataStore } from "../data/store.js";

// Interior geometry is unavailable. These short connectors are explicitly
// approximate walking legs, never instructions to ride/drive through a building.
function connector(from: number[], to: number[], instruction: string): RouteStep[] {
  const distance = haversineMeters(from[0]!, from[1]!, to[0]!, to[1]!);
  if (distance < 1) return [];
  return [{ instruction, mode: "walk", maneuver: "walk",
    geometry: { type: "LineString", coordinates: [from, to] },
    distanceMeters: distance, durationSeconds: distance / 1.2 }];
}

function stepsForPath(graph: RoutingGraph, path: PathResult, bike = false): RouteStep[] {
  const steps: RouteStep[] = [];
  let start = 0;
  while (start < path.edgeIds.length) {
    const edgeAt = (i: number) => graph.outgoing.get(path.nodeIds[i]!)!.find(e => e.id === path.edgeIds[i])!;
    const mode = edgeAt(start).mode;
    let end = start + 1;
    while (end < path.edgeIds.length && edgeAt(end).mode === mode) end++;
    const group = pathToWalkInstructions(graph, {
      nodeIds: path.nodeIds.slice(start, end + 1), edgeIds: path.edgeIds.slice(start, end),
      distanceMeters: 0, durationSeconds: 0,
    }, mode === "indoor" ? "walk" : mode).steps.filter(s => s.maneuver !== "arrive");
    if (group[0]) group[0].instruction = `${mode === "bike" ? "Ride" : mode === "drive" ? "Drive" : bike ? "Walk your bike" : "Walk"}: ${group[0].instruction}`;
    steps.push(...group);
    start = end;
  }
  return steps;
}

export function createVehicleRouter(store: DataStore, walkGraph: RoutingGraph, walkIndex: NodeSpatialIndex) {
  const bike = buildModeGraph(store.bike.features as LineFeature[], "bike").graph;
  // Pedestrian-only links remain walking legs. Riding and walking share OSM nodes.
  for (const [id, node] of walkGraph.nodes) bike.nodes.set(id, node);
  for (const [id, edges] of walkGraph.outgoing) {
    bike.outgoing.set(id, [...(bike.outgoing.get(id) ?? []), ...edges]);
  }
  // A building centroid can be closest to an isolated stair landing. Snap to
  // the closest shared stair-free component, rather than that dead end.
  const parents = new Map<string, string>();
  function root(id: string): string {
    const parent = parents.get(id);
    if (!parent) { parents.set(id, id); return id; }
    if (parent === id) return id;
    const r = root(parent); parents.set(id, r); return r;
  }
  for (const edges of bike.outgoing.values()) for (const edge of edges) {
    if (!edge.hasStairs) parents.set(root(edge.from), root(edge.to));
  }
  function bikeCandidates(point: GeoPoint) {
    const components = new Map<string, { node: GraphNode; distance: number }>();
    for (const node of bike.nodes.values()) {
      if (!parents.has(node.id)) continue;
      const distance = haversineMeters(...point.coordinates, node.lon, node.lat);
      if (distance > 150) continue;
      const component = root(node.id);
      if (distance < (components.get(component)?.distance ?? Infinity)) components.set(component, { node, distance });
    }
    return components;
  }
  const drive = buildModeGraph(store.roads.features as LineFeature[], "drive").graph;
  const driveIndex = NodeSpatialIndex.fromGraph(drive);

  function accessCandidates(point: GeoPoint, outbound: boolean, objective: "fastest" | "shortest", isBlocked?: PathConstraints["isBlocked"]) {
    const walkingNode = walkIndex.nearest(...point.coordinates, 150);
    if (!walkingNode) return [];
    const nodes = [...drive.nodes.values()].filter(n => walkGraph.nodes.has(n.id))
      .map(n => ({ n, distance: haversineMeters(...point.coordinates, n.lon, n.lat) }))
      .filter(n => n.distance <= 500).sort((a, b) => a.distance - b.distance).slice(0, 8);
    return nodes.flatMap(({ n }) => {
      const path = aStar(walkGraph, outbound ? walkingNode.id : n.id, outbound ? n.id : walkingNode.id, { mode: "walk", objective, isBlocked, applyConstruction:true });
      return path && path.distanceMeters <= 750 ? [{ n, walkingNode, path }] : [];
    }).sort((a, b) => (objective === "shortest" ? a.path.distanceMeters - b.path.distanceMeters : a.path.durationSeconds - b.path.durationSeconds)).slice(0, 3);
  }

  const calculate = (origin: GeoPoint, destination: GeoPoint, mode: "bike" | "drive", objective: "fastest" | "shortest", penalizedSegments?: Set<string>, isBlocked?: PathConstraints["isBlocked"]): RouteOption[] | { status: number; error: string } => {
    let steps: RouteStep[] = [];
    let start: GraphNode | null;
    let goal: GraphNode | null;
    if (mode === "bike") {
      const starts = bikeCandidates(origin), goals = bikeCandidates(destination);
      const pairs = [...starts].flatMap(([component, a]) => {
        const b = goals.get(component);
        return b ? [{ a, b }] : [];
      }).sort((x,y) => x.a.distance + x.b.distance - y.a.distance - y.b.distance);
      let selected: { a: GraphNode; b: GraphNode; path: PathResult } | undefined;
      for (const { a, b } of pairs) {
        const path = aStar(bike, a.node.id, b.node.id, { mode: "bike", objective, penalizedSegments, isBlocked, avoidStairs: true, applyConstruction: true });
        if (path) { selected = { a: a.node, b: b.node, path }; break; }
      }
      if (!selected) return { status: 404, error: "No connected stair-free bike route found near these buildings." };
      start = selected.a; goal = selected.b;
      steps = stepsForPath(bike, selected.path, true);
    } else {
      const starts = accessCandidates(origin, true, objective, isBlocked);
      const goals = accessCandidates(destination, false, objective, isBlocked);
      let best: { steps: RouteStep[]; start: GraphNode; goal: GraphNode; duration: number } | undefined;
      for (const a of starts) for (const b of goals) {
        const path = aStar(drive, a.n.id, b.n.id, { mode: "drive", objective, penalizedSegments, isBlocked, applyConstruction: true });
        if (!path || !path.edgeIds.length) continue;
        const duration = objective === "shortest"
          ? a.path.distanceMeters + path.distanceMeters + b.path.distanceMeters
          : a.path.durationSeconds + path.durationSeconds + b.path.durationSeconds;
        if (!best || duration < best.duration) best = {
          duration, start: a.walkingNode, goal: b.walkingNode,
          steps: [...stepsForPath(walkGraph, a.path), ...stepsForPath(drive, path), ...stepsForPath(walkGraph, b.path)],
        };
      }
      // Points directly on roads may not have pedestrian access (e.g. foot=no).
      if (!best) {
        start = driveIndex.nearest(...origin.coordinates, 30);
        goal = driveIndex.nearest(...destination.coordinates, 30);
        const path = start && goal && aStar(drive, start.id, goal.id, { mode: "drive", objective, penalizedSegments, isBlocked, applyConstruction:true });
        if (!path || !start || !goal) return { status: 404, error: "No connected driving route with nearby walking access. Try a road or parking entrance." };
        steps = stepsForPath(drive, path);
      } else { start = best.start; goal = best.goal; steps = best.steps; }
    }
    steps = [
      ...connector(origin.coordinates, [start.lon, start.lat], "Walk outside to the mapped path (approximate access; indoor directions unavailable)"),
      ...steps,
      ...connector([goal.lon, goal.lat], destination.coordinates, "Walk from the mapped path to your destination (approximate access; use a public entrance)"),
    ];
    const coordinates = [origin.coordinates, ...steps.flatMap(s => s.geometry.coordinates), destination.coordinates]
      .filter((c, i, all) => i === 0 || c[0] !== all[i - 1]![0] || c[1] !== all[i - 1]![1]);
    steps.push({ instruction: "Arrive at your destination", mode: "walk", maneuver: "arrive", distanceMeters: 0, durationSeconds: 0,
      geometry: { type: "LineString", coordinates: [destination.coordinates] } });
    return [{ id: `${mode}-recommended`, label: mode === "bike" ? (steps.some(s => s.mode === "bike") ? "Bike + walking access" : "Walk your bike") : "Drive + walking access (estimated)",
      mode, steps, geometry: { type: "LineString", coordinates },
      distanceMeters: steps.reduce((sum, s) => sum + s.distanceMeters, 0),
      durationSeconds: steps.reduce((sum, s) => sum + s.durationSeconds, 0) }];
  };
  return (origin: GeoPoint, destination: GeoPoint, mode: "bike" | "drive", isBlocked?: PathConstraints["isBlocked"]) => {
    const fastest=calculate(origin,destination,mode,"fastest",undefined,isBlocked);
    if(!Array.isArray(fastest))return fastest;
    const shortest=calculate(origin,destination,mode,"shortest",undefined,isBlocked);
    const candidates=[...fastest,...(Array.isArray(shortest)?shortest:[])];
    const penalties=penalizeRoute(fastest[0]!);
    for(let i=0;i<2;i++) {
      const alternative=calculate(origin,destination,mode,"fastest",penalties,isBlocked);
      if(!Array.isArray(alternative))break;
      candidates.push(...alternative);
      for(const segment of penalizeRoute(alternative[0]!))penalties.add(segment);
    }
    return rankRoutes(candidates);
  };
}

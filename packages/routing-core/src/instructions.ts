import type { GeoLineString, RouteStep, TravelMode } from "@cavmaps/types";
import type { GraphEdge, GraphNode, PathResult, RoutingGraph } from "./index.js";

function bearing(a: GraphNode, b: GraphNode): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const Δλ = toRad(b.lon - a.lon);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x =
    Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function cardinal(deg: number): string {
  const dirs = [
    "north",
    "northeast",
    "east",
    "southeast",
    "south",
    "southwest",
    "west",
    "northwest",
  ];
  return dirs[Math.round(deg / 45) % 8]!;
}

function turnType(fromBearing: number, toBearing: number): string {
  let delta = ((toBearing - fromBearing + 540) % 360) - 180;
  if (Math.abs(delta) < 25) return "straight";
  if (delta > 0 && delta < 135) return "right";
  if (delta < 0 && delta > -135) return "left";
  return "u-turn";
}

function streetName(edge: GraphEdge | undefined): string | undefined {
  const name = edge?.attributes?.name;
  return name && name.length > 0 ? name : undefined;
}

/**
 * Convert an A* path into human-readable walk steps.
 * Kept separate from the shortest-path algorithm by design.
 */
export function pathToWalkInstructions(
  graph: RoutingGraph,
  path: PathResult,
  mode: TravelMode = "walk",
): { steps: RouteStep[]; geometry: GeoLineString } {
  const edgeMap = new Map([...graph.outgoing.values()].flat().map(e => [e.id, e]));
  const coords: [number, number][] = [];
  const nodes = path.nodeIds
    .map((id) => graph.nodes.get(id))
    .filter((n): n is GraphNode => Boolean(n));

  for (const n of nodes) coords.push([n.lon, n.lat]);

  const geometry: GeoLineString = { type: "LineString", coordinates: coords };
  if (nodes.length < 2) {
    return {
      geometry,
      steps: [
        {
          instruction: "You have arrived",
          distanceMeters: 0,
          durationSeconds: 0,
          geometry,
          mode,
          maneuver: "arrive",
        },
      ],
    };
  }

  const steps: RouteStep[] = [];
  let segmentStart = 0;
  let prevBearing = bearing(nodes[0]!, nodes[1]!);
  const edgeAt = (i: number) => edgeMap.get(path.edgeIds[i]!);
  const pathLabel = (i: number): string => {
    const edge = edgeAt(i);
    const name = streetName(edge);
    if (name) return name;
    const type = edge?.attributes?.roadType;
    const generic = edge?.attributes?.pathKind === "sidewalk" ? "the sidewalk"
      : type === "cycleway" ? "the cycleway"
      : type === "corridor" ? "the corridor"
      : ["footway", "path", "pedestrian", "crossing"].includes(type ?? "") ? "the walkway"
      : "the road";
    // Name a real upcoming way as a destination, never as this unnamed path's name.
    let distance = 0;
    for (let j = i; j < path.edgeIds.length; j++) {
      const next = edgeAt(j);
      if (distance > 150) break;
      const nextName = streetName(next);
      if (nextName) return `${generic} toward ${nextName}`;
      distance += next?.distanceMeters ?? 0;
    }
    return generic;
  };
  const instructionFor = (i: number, heading: number, turn: string) => {
    const edge = edgeAt(i);
    const label = pathLabel(i);
    if (edge?.hasStairs) return `Take ${streetName(edge) ? `the stairs on ${label}` : "the stairs"}`;
    if (turn === "u-turn") return `Make a U-turn on ${label}`;
    if (streetName(edge)) return `Follow ${label} ${cardinal(heading)}`;
    if (turn === "left" || turn === "right") return `Turn ${turn} onto ${label}`;
    return `Continue ${cardinal(heading)} along ${label}`;
  };

  const flush = (endIdx: number, instruction: string, maneuver: string) => {
    const slice = nodes.slice(segmentStart, endIdx + 1);
    if (slice.length < 2) return;
    const line: GeoLineString = {
      type: "LineString",
      coordinates: slice.map((n) => [n.lon, n.lat]),
    };
    let distance = 0;
    let duration = 0;
    for (let i = segmentStart; i < endIdx; i++) {
      const edge = edgeMap.get(path.edgeIds[i]!);
      distance += edge?.distanceMeters ?? 0;
      duration += edge?.baseTravelTimeSeconds ?? 0;
    }
    steps.push({
      instruction,
      distanceMeters: distance,
      durationSeconds: duration,
      geometry: line,
      mode,
      maneuver,
    });
    segmentStart = endIdx;
  };

  let pendingInstruction = instructionFor(0, prevBearing, "depart");
  let pendingManeuver = edgeAt(0)?.hasStairs ? "stairs" : "depart";

  for (let i = 1; i < nodes.length - 1; i++) {
    const nextBearing = bearing(nodes[i]!, nodes[i + 1]!);
    const turn = turnType(prevBearing, nextBearing);
    const edge = edgeAt(i);
    const previousEdge = edgeAt(i - 1);
    const nameChanged = streetName(edge) !== streetName(previousEdge);
    const stairsChanged = edge?.hasStairs !== previousEdge?.hasStairs;
    if (turn !== "straight" || nameChanged || stairsChanged || pathLabel(i) !== pathLabel(i - 1)) {
      flush(i, pendingInstruction, pendingManeuver);
      pendingInstruction = instructionFor(i, nextBearing, turn);
      pendingManeuver = edge?.hasStairs ? "stairs" : turn;
    }
    prevBearing = nextBearing;
  }

  flush(nodes.length - 1, pendingInstruction, pendingManeuver);
  steps.push({
    instruction: "Arrive at your destination",
    distanceMeters: 0,
    durationSeconds: 0,
    geometry: {
      type: "LineString",
      coordinates: [coords[coords.length - 1]!],
    },
    mode,
    maneuver: "arrive",
  });

  return { steps, geometry };
}

export function formatDuration(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return `${m} min`;
}

export function formatDistance(meters: number): string {
  if (meters < 1609.34 / 10) {
    const ft = Math.round(meters * 3.28084);
    return `${ft} ft`;
  }
  const mi = meters / 1609.34;
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}

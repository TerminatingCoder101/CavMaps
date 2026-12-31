import type {
  GeoPoint,
  RouteOption,
  RouteRequest,
  SearchResult,
} from "@cavmaps/types";
import {
  aStar,
  buildWalkGraph,
  NodeSpatialIndex,
  pathToWalkInstructions,
  type LineFeature,
  type RoutingGraph,
  type PathConstraints,
} from "@cavmaps/routing-core";
import { penalizeRoute, rankRoutes } from "./alternatives.js";
import { createAccessRouter } from "./access.js";
import { createVehicleRouter } from "./vehicle.js";
import type { DataStore } from "../data/store.js";
import { isDeepStrictEqual } from "node:util";
import { setImmediate } from "node:timers/promises";

export interface RoutingEngine {
  walkGraph: RoutingGraph;
  walkIndex: NodeSpatialIndex;
  stats: { nodes: number; edges: number; features: number };
  route(req: RouteRequest, isBlocked?: PathConstraints["isBlocked"]): RouteOption[] | { error: string; status: number };
}

function isGeoPoint(v: RouteRequest["origin"]): v is GeoPoint {
  return (
    typeof v === "object" &&
    v !== null &&
    "type" in v &&
    (v as GeoPoint).type === "Point" &&
    Array.isArray((v as GeoPoint).coordinates)
  );
}

export function resolvePoint(
  store: DataStore,
  ref: RouteRequest["origin"],
): GeoPoint | null {
  if (isGeoPoint(ref)) return ref;
  if (ref && typeof ref === "object" && "locationId" in ref) {
    const hit = store.searchIndex.find((s: SearchResult) => s.id === ref.locationId);
    return hit?.position ?? null;
  }
  return null;
}

// The search index is also an engine input when resolving location IDs.
// Compare immutable snapshots in batches so other requests can run between them.
export async function refreshRoutingEngine(engine: RoutingEngine, previous: DataStore, next: DataStore) {
  for (const key of ['paths', 'roads', 'bike', 'buildings', 'entrances', 'searchIndex'] as const) {
    const a = key === 'searchIndex' ? previous.searchIndex : previous[key].features;
    const b = key === 'searchIndex' ? next.searchIndex : next[key].features;
    if (a.length !== b.length) return createRoutingEngine(next);
    for (let i = 0; i < a.length; i++) {
      if (!isDeepStrictEqual(a[i], b[i])) return createRoutingEngine(next);
      if (i % 512 === 511) await setImmediate();
    }
  }
  return engine;
}

export function createRoutingEngine(store: DataStore): RoutingEngine {
  const features = store.paths.features as LineFeature[];
  const { graph, stats } = buildWalkGraph(features);
  const walkIndex = NodeSpatialIndex.fromGraph(graph);
  const accessRoute = createAccessRouter(store, graph, walkIndex);
  const vehicleRoute = createVehicleRouter(store, graph, walkIndex);

  console.log(
    `Walk graph ready: ${stats.nodes} nodes, ${stats.edges} edges from ${stats.features} path features`,
  );

  return {
    walkGraph: graph,
    walkIndex,
    stats,
    route(req: RouteRequest, isBlocked) {
      if (req.mode === "transit") {
        return {
          status: 501,
          error: "UTS trip planning is not available yet: route maps are loaded, but service calendars and ordered stop times are not connected.",
        };
      }

      const origin = resolvePoint(store, req.origin);
      const destination = resolvePoint(store, req.destination);
      if (!origin || !destination) {
        return { status: 400, error: "Could not resolve origin or destination" };
      }

      if (![origin, destination].every(p => p.coordinates.length === 2 && p.coordinates.every(Number.isFinite) && Math.abs(p.coordinates[0]) <= 180 && Math.abs(p.coordinates[1]) <= 90)) {
        return { status: 400, error: "Coordinates must be valid longitude/latitude pairs" };
      }
      if (req.mode === "bike" || req.mode === "drive") return vehicleRoute(origin, destination, req.mode, isBlocked);
      if (req.mode !== "walk") return { status: 400, error: "Unknown travel mode" };

      const base = {
        mode: "walk" as const,
        isBlocked,
        avoidStairs: req.accessibility?.avoidStairs ?? false,
        wheelchair: req.accessibility?.wheelchair ?? false,
        applyConstruction: true,
        applyTraffic: false,
      };

      const restricted = base.avoidStairs || base.wheelchair;
      const access = restricted ? accessRoute(req, origin, destination, base) : undefined;
      if (restricted && !access) return {
        status: 404,
        error: "No connected stair-free outdoor path could be confirmed. Try a mapped walkway or another entrance.",
      };
      const constraints = access?.constraints ?? base;
      const start = access?.start ?? walkIndex.nearest(...origin.coordinates, 400);
      const goal = access?.goal ?? walkIndex.nearest(...destination.coordinates, 400);
      if (!start || !goal) return {status:404,error:"No nearby pedestrian path found. Try a location closer to campus walkways."};
      const path = access?.path ?? aStar(graph, start.id, goal.id, constraints);
      if (!path) {
        return {
          status: 404,
          error: "No walking route found between these points",
        };
      }

      const { steps, geometry } = pathToWalkInstructions(graph, path, "walk");
      const edges = path.edgeIds.map((id, i) => graph.outgoing.get(path.nodeIds[i]!)!.find(e => e.id === id)!);
      const options: RouteOption[] = [
        {
          id: "walk-fastest",
          label: "Fastest",
          mode: "walk",
          distanceMeters: path.distanceMeters,
          durationSeconds: path.durationSeconds,
          geometry,
          steps,
          accessibility: {
            stairs: edges.some(e => e.hasStairs),
            elevators: false,
            // Stair data alone cannot establish wheelchair suitability.
            wheelchairFriendly: false,
          },
        },
      ];

      const stairsOnly = (id:string) => graph.outgoing.get(id)?.every(e=>e.hasStairs);
      if (!restricted && !stairsOnly(start.id) && !stairsOnly(goal.id) && edges.some(e=>e.hasStairs || !e.accessible) && (req.alternatives || req.accessibility?.avoidStairs === undefined)) {
        const accessiblePath = aStar(graph, start.id, goal.id, {
          ...constraints,
          avoidStairs: true,
          wheelchair: true,
        });
        if (
          accessiblePath &&
          Math.abs(accessiblePath.durationSeconds - path.durationSeconds) > 15
        ) {
          const alt = pathToWalkInstructions(graph, accessiblePath, "walk");
          options.push({
            id: "walk-accessible",
            label: "Stair-free",
            mode: "walk",
            distanceMeters: accessiblePath.distanceMeters,
            durationSeconds: accessiblePath.durationSeconds,
            geometry: alt.geometry,
            steps: alt.steps,
            accessibility: {
              stairs: false,
              elevators: false,
              wheelchairFriendly: false,
            },
          });
        }
      }

      const shortestPath=aStar(graph,start.id,goal.id,{...constraints,objective:"shortest"});
      if(shortestPath) {
        const rendered=pathToWalkInstructions(graph,shortestPath,"walk");
        options.push({id:"walk-shortest",label:"Shortest distance",mode:"walk",distanceMeters:shortestPath.distanceMeters,durationSeconds:shortestPath.durationSeconds,...rendered});
      }
      const penalties=penalizeRoute(options[0]!);
      for(let i=0;i<2;i++) {
        const alternative=aStar(graph,start.id,goal.id,{...constraints,penalizedSegments:penalties});
        if(!alternative)break;
        const rendered=pathToWalkInstructions(graph,alternative,"walk");
        const option: RouteOption={id:`walk-alternative-${i}`,label:"Alternative",mode:"walk",distanceMeters:alternative.distanceMeters,durationSeconds:alternative.durationSeconds,...rendered};
        options.push(option);
        for(const segment of penalizeRoute(option))penalties.add(segment);
      }
      const ranked = rankRoutes(options);
      if (access) for (const route of ranked) {
        route.accessibility = {stairs:false, elevators:false, wheelchairFriendly:false, notice:access.notice};
        const last = route.steps.at(-1);
        if(last?.maneuver==="arrive") last.instruction="Arrive at the outdoor route endpoint";
      }
      return ranked;
    },
  };
}

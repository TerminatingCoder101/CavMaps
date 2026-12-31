/** Shared domain types for CavMaps — keep frontend, API, and routing aligned. */

export type TravelMode = "walk" | "bike" | "drive" | "transit";
export type * from "./transit.js";

export type LocationKind =
  | "building"
  | "room"
  | "entrance"
  | "parking"
  | "bus_stop"
  | "bus_route"
  | "poi"
  | "address"
  | "landmark"
  | "dining"
  | "library"
  | "lab"
  | "office"
  | "classroom";

export interface GeoPoint {
  type: "Point";
  coordinates: [number, number]; // [lon, lat]
}

export interface GeoPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

export interface GeoMultiPolygon {
  type: "MultiPolygon";
  coordinates: number[][][][];
}

export interface GeoLineString {
  type: "LineString";
  coordinates: number[][];
}

export type Geometry = GeoPoint | GeoPolygon | GeoMultiPolygon | GeoLineString;

export interface Building {
  id: string;
  osmId?: string;
  name: string;
  shortName?: string;
  abbreviation?: string;
  aliases: string[];
  address?: string;
  centroid: GeoPoint;
  footprint?: GeoPolygon | GeoMultiPolygon;
  floors?: number;
  wheelchair?: "yes" | "no" | "limited" | "unknown";
  source: "osm" | "uva" | "manual";
  updatedAt: string;
}

export interface Room {
  id: string;
  buildingId: string;
  number: string;
  name?: string;
  floor: string;
  kind: Extract<LocationKind, "room" | "classroom" | "office" | "lab" | "library">;
  /** Relative or absolute position; may be approximate until indoor GIS lands. */
  position?: GeoPoint;
  wheelchair?: boolean;
  source: "uva" | "manual" | "placeholder";
}

export interface Entrance {
  id: string;
  buildingId: string;
  name?: string;
  position: GeoPoint;
  accessible: boolean;
  vehicleAccessible: boolean;
  level?: string;
  source: "osm" | "uva" | "manual" | "inferred";
}

export interface BusStop {
  id: string;
  gtfsStopId: string;
  code?: string;
  name: string;
  position: GeoPoint;
  wheelchairBoarding?: 0 | 1 | 2;
  routeIds: string[];
}

export interface BusRoute {
  id: string;
  gtfsRouteId: string;
  shortName: string;
  longName: string;
  color?: string;
  textColor?: string;
  type: number;
  active: boolean;
}

export interface ConstructionEvent {
  id: string;
  name: string;
  geometry: Geometry;
  type:
    | "road_closure"
    | "sidewalk_closure"
    | "building_closure"
    | "construction_zone"
    | "restricted_area"
    | "temporary_path"
    | "temporary_entrance";
  startDate: string;
  endDate: string;
  affectedModes: TravelMode[];
  severity: "low" | "medium" | "high" | "closed";
  description?: string;
  source: string;
  lastUpdated: string;
}

export interface TrafficSegmentState {
  edgeId: string;
  baseTravelTime: number;
  currentTravelTime: number;
  trafficMultiplier: number;
  speed: number;
  roadStatus: "open" | "slow" | "closed";
  constructionStatus: "none" | "partial" | "closed";
  lastUpdated: string;
}

export interface SearchResult {
  id: string;
  kind: LocationKind;
  title: string;
  subtitle?: string;
  score: number;
  position: GeoPoint;
  buildingId?: string;
  roomNumber?: string;
  routeId?: string;
}

export interface RouteRequest {
  origin: GeoPoint | { locationId: string };
  destination: GeoPoint | { locationId: string };
  mode: TravelMode;
  accessibility?: {
    avoidStairs?: boolean;
    wheelchair?: boolean;
  };
  departAt?: string;
  alternatives?: boolean;
}

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoLineString;
  mode: TravelMode | "indoor";
  maneuver?: string;
  transit?: {
    routeId: string;
    routeName: string;
    headsign?: string;
    fromStop: string;
    toStop: string;
    stops: number;
  };
}

export interface RouteOption {
  transitSummary?: { estimated: boolean; departureAt: string; arrivalAt: string; feedCheckedAt: string; warning: string };
  traffic?: { status: "live" | "unavailable"; provider?: string; checkedAt?: string; delaySeconds?: number };
  accessibilityRequest?: { avoidStairs?: boolean; wheelchair?: boolean };
  id: string;
  label: string;
  mode: TravelMode;
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoLineString;
  steps: RouteStep[];
  trafficSummary?: "light" | "moderate" | "heavy";
  accessibility?: {
    stairs: boolean;
    elevators: boolean;
    wheelchairFriendly: boolean;
    notice?: string;
  };
  transfers?: number;
}

export interface CampusBounds {
  south: number;
  west: number;
  north: number;
  east: number;
  center: [number, number]; // [lon, lat]
}

export const UVA_CAMPUS_BOUNDS: CampusBounds = {
  south: 38.025,
  west: -78.535,
  north: 38.055,
  east: -78.48,
  center: [-78.508, 38.036],
};
export * from "./transit-errors.js";

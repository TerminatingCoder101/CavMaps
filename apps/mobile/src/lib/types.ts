/** Local copy of campus constants — keep mobile install independent of monorepo workspaces. */
export const UVA_CAMPUS_BOUNDS = {
  south: 38.025,
  west: -78.535,
  north: 38.055,
  east: -78.48,
  center: [-78.508, 38.036] as [number, number],
};

export type TravelMode = "walk" | "bike" | "drive" | "transit";

export interface GeoPoint {
  type: "Point";
  coordinates: [number, number];
}

export interface GeoLineString {
  type: "LineString";
  coordinates: number[][];
}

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

export interface RouteStep {
  transit?: { routeId: string; routeName: string; fromStop: string; toStop: string; headsign?: string; stops: number };
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoLineString;
  mode: TravelMode | "indoor";
  maneuver?: string;
}

export interface RouteOption {
  transitSummary?: { estimated: boolean; departureAt: string; arrivalAt: string; feedCheckedAt: string; warning: string };
  transfers?: number;
  traffic?: { status: "live" | "unavailable"; provider?: string; checkedAt?: string; delaySeconds?: number };
  accessibilityRequest?: { avoidStairs?: boolean; wheelchair?: boolean };
  id: string;
  label: string;
  mode: TravelMode;
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoLineString;
  steps: RouteStep[];
  accessibility?: {
    stairs: boolean;
    elevators: boolean;
    wheelchairFriendly: boolean;
    notice?: string;
  };
}

import type { SearchResult } from "@cavmaps/types";
import { UVA_CAMPUS_BOUNDS } from "@cavmaps/types";

export type LayerToggles = {
  buildings: boolean;
  paths: boolean;
  roads: boolean;
  bike: boolean;
  parking: boolean;
  busStops: boolean;
  busRoutes: boolean;
  pois: boolean;
};

export const DEFAULT_LAYERS: LayerToggles = {
  buildings: true,
  paths: true,
  roads: true,
  bike: false,
  parking: false,
  busStops: true,
  busRoutes: false,
  pois: true,
};

export type SelectedPlace = {
  id: string;
  title: string;
  subtitle?: string;
  kind: SearchResult["kind"] | "map";
  lon: number;
  lat: number;
  buildingId?: string;
  roomNumber?: string;
  routeId?: string;
};

export const MAP_CENTER: [number, number] = UVA_CAMPUS_BOUNDS.center;
export const MAP_ZOOM = 15.2;

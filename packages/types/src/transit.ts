/** Public UTS data. IDs come from the feed, never from route names. */
export interface TransitRoute {
  id: string; gtfsRouteId: string; providerId: number;
  shortName: string; longName: string; color: string; textColor: string;
  type: number; active: boolean; description: string; stopIds: string[];
}
export interface TransitStop {
  id: string; gtfsStopId: string; providerId?: number; name: string;
  position: { type: 'Point'; coordinates: [number, number] };
  wheelchairBoarding: number; routeIds: string[];
}
export interface TransitShape {
  id: string; routeId: string; coordinates: [number, number][];
}
export interface TransitService {
  id: string; weekdays: number[]; startDate: string; endDate: string;
}
export interface TransitTrip {
  id: string; routeId: string; serviceId: string; shapeId: string; headsign: string;
  wheelchairAccessible: number;
  stops: { stopId: string; arrival: number; departure: number; pickup: boolean; dropOff: boolean }[];
  frequencies: { start: number; end: number; headway: number; exact: boolean }[];
}
export interface TransitCatalog {
  version: 1; source: string; fetchedAt: string; timezone: string;
  routes: TransitRoute[]; stops: TransitStop[]; shapes: TransitShape[];
}
export interface TransitFeed extends TransitCatalog {
  services: TransitService[];
  exceptions: { serviceId: string; date: string; added: boolean }[];
  trips: TransitTrip[];
}
export interface TransitVehicle {
  id: string; name: string; routeId: string; latitude: number; longitude: number;
  heading: number; updatedAt: string; delayed: boolean;
}
export interface TransitLive {
  status: 'live' | 'stale' | 'unavailable'; checkedAt: string | null;
  vehicles: TransitVehicle[];
  routes: { routeId: string; running: boolean; description: string }[];
  routesCheckedAt: string | null;
}
export interface TransitArrivals {
  status: 'live' | 'stale' | 'unavailable'; checkedAt: string | null;
  arrivals: { routeId: string; stopId: string; vehicleId: string; arrivesAt: string; arriving: boolean }[];
}

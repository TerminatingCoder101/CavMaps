export type { TransitCatalog, TransitRoute, TransitStop, TransitLive, TransitArrivals } from '../../../../packages/types/src/transit';
import type { TransitCatalog, TransitLive, TransitArrivals } from '../../../../packages/types/src/transit';
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const text = (v: unknown, max = 500): v is string => typeof v === 'string' && v.length <= max;
const list = (v: unknown, max: number): v is unknown[] => Array.isArray(v) && v.length <= max;
const coord = (p: unknown): boolean => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] > -78.7 && p[0] < -78.3 && p[1] > 37.9 && p[1] < 38.2;
const date = (v: unknown) => text(v) && Number.isFinite(Date.parse(v));
export function isTransitCatalog(v: unknown): v is TransitCatalog {
  return object(v) && v.version === 1 && v.timezone === 'America/New_York' && date(v.fetchedAt) && text(v.source) &&
    list(v.routes, 100) && v.routes.every(r => object(r) && text(r.id) && text(r.longName) && text(r.shortName) && text(r.description) && typeof r.color === 'string' && /^#[a-f\d]{6}$/i.test(r.color) && list(r.stopIds, 2000) && r.stopIds.every(id => text(id))) &&
    list(v.stops, 2000) && v.stops.every(s => object(s) && text(s.id) && text(s.name) && object(s.position) && coord(s.position.coordinates) && list(s.routeIds, 100) && s.routeIds.every(id => text(id))) &&
    list(v.shapes, 300) && v.shapes.every(s => object(s) && text(s.id) && text(s.routeId) && list(s.coordinates, 30000) && s.coordinates.every(coord));
}
export function isTransitLive(v: unknown): v is TransitLive {
  return object(v) && ['live','stale','unavailable'].includes(String(v.status)) && (v.checkedAt === null || date(v.checkedAt)) &&
    (v.routesCheckedAt === null || date(v.routesCheckedAt)) &&
    list(v.vehicles, 250) && v.vehicles.every(b => object(b) && text(b.id) && text(b.name) && text(b.routeId) && coord([b.longitude,b.latitude]) && Number.isFinite(b.heading) && date(b.updatedAt)) &&
    list(v.routes, 100) && v.routes.every(r => object(r) && text(r.routeId) && typeof r.running === 'boolean' && text(r.description));
}
export function isTransitArrivals(v: unknown): v is TransitArrivals {
  return object(v) && ['live','stale','unavailable'].includes(String(v.status)) && (v.checkedAt === null || date(v.checkedAt)) &&
    list(v.arrivals, 100) && v.arrivals.every(a => object(a) && text(a.routeId) && text(a.stopId) && text(a.vehicleId) && date(a.arrivesAt) && typeof a.arriving === 'boolean');
}

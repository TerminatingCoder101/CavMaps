import type { GeoPoint, RouteOption, RouteStep, TransitFeed, TransitStop, TransitTrip, RouteRequest } from '@cavmaps/types';
import { haversineMeters, type PathConstraints } from '@cavmaps/routing-core';
import type { RoutingEngine } from '../routing/engine.js';
import { nextBoarding, serviceDays } from './timetable.js';

const distance = (a: number[], b: number[]) => haversineMeters(a[0]!, a[1]!, b[0]!, b[1]!);
type Label = { time: number; steps: RouteStep[]; used: string[]; estimated: boolean };
const line = (coordinates: number[][]) => ({ type: 'LineString' as const, coordinates });
const physicalKey = (s: TransitStop) => s.providerId !== undefined ? `provider-${s.providerId}` : s.position.coordinates.join(',');

/** Shapes retain the feed's travel direction, including a loop across its seam. */
export function rideGeometry(feed: TransitFeed, trip: TransitTrip, from: TransitStop, to: TransitStop): number[][] | null {
  const shape = feed.shapes.find(s => s.routeId === trip.routeId && s.id === trip.shapeId)?.coordinates;
  if (!shape?.length) return null;
  const closest = (point: number[]) => {
    let index = 0, best = Infinity;
    shape.forEach((p, i) => { const d = distance(p, point); if (d < best) { index = i; best = d; } });
    return { index, distance: best };
  };
  const a = closest(from.position.coordinates), b = closest(to.position.coordinates);
  if (a.distance > 120 || b.distance > 120) return null;
  if (a.index <= b.index) return [from.position.coordinates, ...shape.slice(a.index, b.index + 1), to.position.coordinates];
  if (distance(shape[0]!, shape.at(-1)!) > 100) return null;
  return [from.position.coordinates, ...shape.slice(a.index), ...shape.slice(0, b.index + 1), to.position.coordinates];
}

export function planTransit(feed: TransitFeed, engine: RoutingEngine, origin: GeoPoint, destination: GeoPoint,
  accessibility: RouteRequest['accessibility'], blocked: PathConstraints['isBlocked'], now = Date.now(), inactiveRoutes = new Set<string>()): RouteOption[] {
  if (now - Date.parse(feed.fetchedAt) > 30 * 86400000 || Date.parse(feed.fetchedAt) > now + 60000) return [];
  const horizon = now + 2 * 3600000;
  const trips = feed.trips.filter(t => !inactiveRoutes.has(t.routeId) && (!accessibility?.wheelchair || t.wheelchairAccessible === 1));
  const routes = new Map(feed.routes.map(r => [r.id, r]));
  const stops = new Map(feed.stops.map(s => [s.id, s]));
  const footCache = new Map<string, RouteOption | null>();
  const walk = (a: GeoPoint, b: GeoPoint) => {
    const key = `${a.coordinates.join(',')}/${b.coordinates.join(',')}`;
    if (footCache.has(key)) return footCache.get(key)!;
    const near = distance(a.coordinates, b.coordinates);
    let result: RouteOption | null = null;
    if (near <= 3 && !blocked?.(a.coordinates, b.coordinates, 'walk')) {
      result = { id: 'at-stop', label: 'At stop', mode: 'walk', distanceMeters: near, durationSeconds: Math.ceil(near / 1.2), geometry: line([a.coordinates,b.coordinates]), steps: [] };
    } else {
      const options = engine.route({ origin: a, destination: b, mode: 'walk', accessibility, alternatives: false }, blocked);
      if (Array.isArray(options)) result = options[0] ?? null;
      if (result && (result.distanceMeters > 1100 || result.geometry.coordinates.some((p, i, points) => i > 0 && blocked?.(points[i - 1]!, p, 'walk')))) result = null;
    }
    footCache.set(key, result); return result;
  };
  const nearby = (point: GeoPoint) => {
    const ordered = feed.stops.filter(s => (!accessibility?.wheelchair || s.wheelchairBoarding === 1) && s.routeIds.some(id => trips.some(t => t.routeId === id)))
      .map(stop => ({ stop, distance: distance(point.coordinates, stop.position.coordinates) })).filter(s => s.distance <= 750).sort((a, b) => a.distance - b.distance);
    const selected = new Set<string>();
    for (const { stop } of ordered) { selected.add(physicalKey(stop)); if (selected.size >= 4) break; }
    return ordered.filter(({ stop }) => selected.has(physicalKey(stop))).map(s => s.stop);
  };
  const walkStep = (path: RouteOption, instruction: string): RouteStep => ({ instruction, mode: 'walk', geometry: path.geometry, distanceMeters: path.distanceMeters, durationSeconds: path.durationSeconds });
  const access = new Map<string, Label>();
  for (const stop of nearby(origin)) {
    const path = walk(origin, stop.position); if (!path) continue;
    access.set(stop.id, { time: now + path.durationSeconds * 1000, steps: [walkStep(path, `Walk to ${stop.name}`)], used: [], estimated: false });
  }
  const exits = new Map<string, RouteOption>();
  for (const stop of nearby(destination)) { const path = walk(stop.position, destination); if (path) exits.set(stop.id, path); }
  const candidates: Label[] = [];
  const days = serviceDays(feed, now);
  let frontier = access;
  for (let round = 0; round < 2; round++) {
    const reached = new Map<string, Label>();
    for (const trip of trips) {
      const route = routes.get(trip.routeId); if (!route) continue;
      for (let i = 0; i < trip.stops.length - 1; i++) {
        const fromTime = trip.stops[i]!, prior = frontier.get(fromTime.stopId), from = stops.get(fromTime.stopId);
        if (!prior || !from || prior.used.includes(trip.routeId)) continue;
        const departure = nextBoarding(feed, trip, i, prior.time + 30000, days);
        if (!departure || departure.time > horizon) continue;
        for (let j = i + 1; j < trip.stops.length; j++) {
          const toTime = trip.stops[j]!, to = stops.get(toTime.stopId);
          if (!to || !toTime.dropOff || from.id === to.id) continue;
          const durationSeconds = toTime.arrival - fromTime.departure;
          const arrival = departure.time + durationSeconds * 1000;
          if (durationSeconds <= 0 || arrival > horizon || (reached.get(to.id)?.time ?? Infinity) <= arrival) continue;
          const coordinates = rideGeometry(feed, trip, from, to);
          if (!coordinates || coordinates.some((p, k) => k > 0 && blocked?.(coordinates[k - 1]!, p, 'transit'))) continue;
          const wait = Math.max(0, Math.round((departure.time - prior.time) / 1000));
          const label: Label = { time: arrival, estimated: prior.estimated || departure.estimated, used: [...prior.used, route.id], steps: [...prior.steps,
            { instruction: `${round ? 'Transfer to' : 'Board'} ${route.longName} at ${from.name} · ${departure.estimated ? 'estimated wait' : 'wait'} ${Math.max(1,Math.round(wait / 60))} min`, mode: 'transit', maneuver: 'board', distanceMeters: 0, durationSeconds: wait, geometry: line([from.position.coordinates,from.position.coordinates]) },
            { instruction: `Ride ${route.longName} to ${to.name} (${j - i} stops)`, mode: 'transit', maneuver: 'ride', durationSeconds,
              distanceMeters: coordinates.reduce((sum, p, k) => sum + (k ? distance(coordinates[k - 1]!, p) : 0), 0), geometry: line(coordinates),
              transit: { routeId: route.id, routeName: route.longName, headsign: trip.headsign, fromStop: from.id, toStop: to.id, stops: j - i } },
          ] };
          reached.set(to.id, label);
          const exit = exits.get(to.id);
          if (exit) candidates.push({ ...label, time: label.time + exit.durationSeconds * 1000, steps: [...label.steps, walkStep(exit, `Get off at ${to.name}, then walk to your destination`)] });
        }
      }
    }
    // Transfer only at the same provider-identified physical stop. No guessed
    // street crossings or implicit transfers to the opposite side of the road.
    frontier = new Map();
    for (const [stopId, label] of reached) {
      const from = stops.get(stopId)!;
      for (const to of feed.stops) {
        if (physicalKey(from) !== physicalKey(to) || distance(from.position.coordinates, to.position.coordinates) > 3) continue;
        if ((frontier.get(to.id)?.time ?? Infinity) <= label.time + 60000) continue;
        frontier.set(to.id, { ...label, time: label.time + 60000, steps: [...label.steps, {
          instruction: `Transfer at ${from.name} · allow at least 1 min`, mode: 'transit', maneuver: 'transfer',
          geometry: line([from.position.coordinates,to.position.coordinates]), distanceMeters: 0, durationSeconds: 60,
        }] });
      }
    }
  }
  const unique = new Set<string>();
  return candidates.sort((a, b) => a.time - b.time).flatMap((candidate, index): RouteOption[] => {
    const key = candidate.used.join('/'); if (unique.has(key) || unique.size >= 3) return []; unique.add(key);
    const coordinates = candidate.steps.flatMap(s => s.geometry.coordinates);
    return [{ id: `uts-${index}-${candidate.used.join('-')}`, label: candidate.used.map(id => routes.get(id)!.longName).join(' → '), mode: 'transit', transfers: candidate.used.length - 1,
      geometry: line(coordinates), steps: candidate.steps, distanceMeters: candidate.steps.reduce((n, s) => n + s.distanceMeters, 0), durationSeconds: Math.round((candidate.time - now) / 1000),
      transitSummary: { estimated: candidate.estimated, departureAt: new Date(now).toISOString(), arrivalAt: new Date(candidate.time).toISOString(), feedCheckedAt: feed.fetchedAt,
        warning: 'GTFS schedule estimate, not a live arrival prediction. Check stop arrivals and UVA service notices before boarding.' } }];
  });
}

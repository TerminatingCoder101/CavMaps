import type { TransitFeed, TransitTrip } from '@cavmaps/types';

/** RFC 4180 fields, including escaped quotes, CRLF, and multiline values. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch === '"') {
      if (quoted && input[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted;
    } else if (ch === ',' && !quoted) { row.push(field); field = ''; }
    else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field); if (row.some(Boolean)) rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (quoted) throw new Error('Unterminated CSV field');
  if (field || row.length) { row.push(field); rows.push(row); }
  const headers = rows.shift() ?? [];
  return rows.map(values => Object.fromEntries(headers.map((name, i) => [name, values[i] ?? ''])));
}
export function gtfsSeconds(value: string): number {
  if (!/^\d{1,2}:[0-5]\d:[0-5]\d$/.test(value)) throw new Error('Invalid GTFS time');
  const [h, m, s] = value.split(':').map(Number);
  if (h! > 47) throw new Error('GTFS time exceeds two service days');
  return h! * 3600 + m! * 60 + s!;
}
type PublicRoute = { RouteID: number; GtfsId: string; IsVisibleOnMap: boolean; InfoText?: string; Stops?: { GtfsId: string; AddressID: number; Order: number }[] };
const point = (lon: string, lat: string): [number, number] => {
  const coordinates: [number, number] = [Number(lon), Number(lat)];
  if (!lon || !lat || !coordinates.every(Number.isFinite) || coordinates[0] < -78.7 || coordinates[0] > -78.3 || coordinates[1] < 37.9 || coordinates[1] > 38.2) throw new Error('Invalid UVA transit coordinate');
  return coordinates;
};
const color = (value: string | undefined, fallback: string) => value && /^[a-f\d]{6}$/i.test(value) ? `#${value}` : fallback;
const id = (value: string | undefined) => { if (!value || !/^[A-Za-z0-9_.:-]{1,100}$/.test(value)) throw new Error('Invalid GTFS identifier'); return value; };

export function parseGtfs(files: Record<string, string>, publicRoutes: PublicRoute[], fetchedAt: string): TransitFeed {
  const csv = (name: string) => parseCsv(files[name] ?? '');
  const agency = csv('agency.txt')[0];
  if (agency?.agency_timezone !== 'America/New_York') throw new Error('Unexpected UVA agency timezone');
  if (!Array.isArray(publicRoutes) || publicRoutes.length > 100) throw new Error('Invalid public route catalog');
  const visible = new Map(publicRoutes.filter(r => r.IsVisibleOnMap === true && Number.isSafeInteger(r.RouteID)).map(r => [r.GtfsId, r]));
  const routes = csv('routes.txt').filter(r => visible.has(r.route_id!)).map(r => {
    const metadata = visible.get(r.route_id!)!;
    return { id: `route-${id(r.route_id)}`, gtfsRouteId: r.route_id!, providerId: metadata.RouteID,
      shortName: (r.route_short_name || r.route_long_name || r.route_id!).trim(), longName: (r.route_long_name || r.route_short_name || r.route_id!).trim(),
      color: color(r.route_color, '#4477BB'), textColor: color(r.route_text_color, '#FFFFFF'), type: Number(r.route_type || 3), active: true,
      description: String(metadata.InfoText ?? '').slice(0, 500), stopIds: [] as string[] };
  });
  const routeIds = new Set(routes.map(r => r.id));
  const trips: TransitTrip[] = csv('trips.txt').filter(t => routeIds.has(`route-${t.route_id}`) && !!t.shape_id).map(t => ({
    id: id(t.trip_id), routeId: `route-${id(t.route_id)}`, serviceId: id(t.service_id), shapeId: id(t.shape_id), headsign: (t.trip_headsign ?? '').slice(0, 250), wheelchairAccessible: Number(t.wheelchair_accessible || 0), stops: [], frequencies: [],
  }));
  const byTrip = new Map(trips.map(t => [t.id, t]));
  const ordered = csv('stop_times.txt').sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence));
  for (const t of ordered) {
    const trip = byTrip.get(t.trip_id!); if (!trip) continue;
    // Missing/interpolated times are not suitable for a promised connection.
    if (!t.arrival_time || !t.departure_time) continue;
    const arrival = gtfsSeconds(t.arrival_time), departure = gtfsSeconds(t.departure_time);
    if (departure < arrival || (trip.stops.at(-1)?.departure ?? 0) > arrival) throw new Error('Non-monotonic GTFS stop times');
    trip.stops.push({ stopId: `stop-${id(t.stop_id)}`, arrival, departure, pickup: !t.pickup_type || t.pickup_type === '0', dropOff: !t.drop_off_type || t.drop_off_type === '0' });
  }
  const frequencyTrips = new Set<string>();
  for (const f of csv('frequencies.txt')) {
    const trip = byTrip.get(f.trip_id!); if (!trip) continue;
    frequencyTrips.add(trip.id);
    const start = gtfsSeconds(f.start_time!), end = gtfsSeconds(f.end_time!), headway = Number(f.headway_secs);
    // The provider includes non-service rows with a zero headway. Never divide by zero or invent times.
    if (end <= start || !Number.isInteger(headway) || headway < 30 || headway > 14400) continue;
    trip.frequencies.push({ start, end, headway, exact: f.exact_times === '1' });
  }
  const usableTrips = trips.filter(t => t.stops.length >= 2 && (!frequencyTrips.has(t.id) || t.frequencies.length > 0));
  const stopRoutes = new Map<string, Set<string>>();
  for (const trip of usableTrips) for (const stop of trip.stops) {
    const set = stopRoutes.get(stop.stopId) ?? new Set<string>(); set.add(trip.routeId); stopRoutes.set(stop.stopId, set);
  }
  const stopMetadata = new Map([...visible.values()].flatMap(r => (r.Stops ?? []).map(s => [s.GtfsId, s] as const)));
  const stops = csv('stops.txt').filter(s => stopRoutes.has(`stop-${s.stop_id}`)).map(s => ({
    id: `stop-${id(s.stop_id)}`, gtfsStopId: s.stop_id!, providerId: stopMetadata.get(s.stop_id!)?.AddressID,
    name: s.stop_name!.trim(), position: { type: 'Point' as const, coordinates: point(s.stop_lon!, s.stop_lat!) },
    wheelchairBoarding: Number(s.wheelchair_boarding || 0), routeIds: [...stopRoutes.get(`stop-${s.stop_id}`)!],
  }));
  const stopIds = new Set(stops.map(s => s.id));
  if (usableTrips.some(t => t.stops.some(s => !stopIds.has(s.stopId)))) throw new Error('Unknown GTFS stop reference');
  for (const r of routes) r.stopIds = [...new Set(usableTrips.filter(t => t.routeId === r.id).flatMap(t => t.stops.map(s => s.stopId)))];
  const shapePoints = new Map<string, { seq: number; coordinates: [number, number] }[]>();
  for (const s of csv('shapes.txt')) {
    const list = shapePoints.get(s.shape_id!) ?? [];
    list.push({ seq: Number(s.shape_pt_sequence), coordinates: point(s.shape_pt_lon!, s.shape_pt_lat!) }); shapePoints.set(s.shape_id!, list);
  }
  const shapes = [...new Map(usableTrips.map(t => [`${t.routeId}/${t.shapeId}`, t])).values()].map(t => ({
    id: t.shapeId, routeId: t.routeId, coordinates: (shapePoints.get(t.shapeId) ?? []).sort((a, b) => a.seq - b.seq).map(p => p.coordinates),
  }));
  if (shapes.some(s => s.coordinates.length < 2)) throw new Error('Missing GTFS route shape');
  const services = csv('calendar.txt').map(s => ({ id: id(s.service_id), weekdays: ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'].flatMap((day, i) => s[day] === '1' ? [i] : []), startDate: s.start_date!, endDate: s.end_date! }));
  const exceptions = csv('calendar_dates.txt').map(s => ({ serviceId: id(s.service_id), date: s.date!, added: s.exception_type === '1' }));
  if (!routes.length || !stops.length || !usableTrips.length || routes.length > 100 || stops.length > 2000 || usableTrips.length > 10000) throw new Error('Empty or excessive UVA transit feed');
  if ([...services.flatMap(s => [s.startDate, s.endDate]), ...exceptions.map(s => s.date)].some(date => !/^\d{8}$/.test(date))) throw new Error('Invalid service date');
  return { version: 1, source: 'UVA TransLoc GTFS', fetchedAt, timezone: agency.agency_timezone, routes, stops, shapes, services, exceptions, trips: usableTrips };
}

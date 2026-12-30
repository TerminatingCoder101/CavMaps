import type { TransitArrivals, TransitFeed, TransitLive } from '@cavmaps/types';

const BASE = 'https://uva.transloc.com/Services/JSONPRelay.svc/';
type Cached<T> = { value: T; checkedAt: number; attemptedAt: number; pending?: Promise<void> };
const entry = <T>(value: T): Cached<T> => ({ value, checkedAt: 0, attemptedAt: -Infinity });
const dotNetTime = (value: unknown): number => {
  const match = typeof value === 'string' ? /^\/Date\((\d+)(?:[+-]\d{4})?\)\/$/.exec(value) : null;
  return match ? Number(match[1]) : NaN;
};
const numberId = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const text = (v: unknown, max = 250) => typeof v === 'string' ? v.slice(0, max) : '';
type Row = Record<string, unknown>;
function rows(value: unknown, limit: number): Row[] {
  if (!Array.isArray(value) || value.length > limit || value.some(r => !r || typeof r !== 'object')) throw new Error('Invalid transit response');
  return value as Row[];
}

/** One shared cache per API process, on-demand refresh, and fixed read-only URLs. */
export class UtsRealtime {
  private vehicles = entry<TransitLive['vehicles']>([]);
  private routeStates = entry<TransitLive['routes']>([]);
  private arrivals = new Map<number, Cached<TransitArrivals['arrivals']>>();
  private windowStart = 0;
  private requests = 0;
  constructor(private request: typeof fetch = fetch, private now = () => Date.now()) {}

  private async get(path: string): Promise<unknown> {
    const now = this.now();
    if (now - this.windowStart >= 60000) { this.windowStart = now; this.requests = 0; }
    if (++this.requests > 40) throw new Error('Transit refresh budget reached');
    const response = await this.request(BASE + path, { signal: AbortSignal.timeout(8000), redirect: 'error', headers: { 'Cache-Control': 'no-cache' } });
    if (!response.ok || !response.body) throw new Error('Transit unavailable');
    const age = Number(response.headers.get('age') ?? 0);
    if (!Number.isFinite(age) || age > 60) throw new Error('Cached transit response is too old');
    const date = response.headers.get('date');
    if (date && Math.abs(this.now() - Date.parse(date)) > 120000) throw new Error('Stale provider response');
    const chunks: Uint8Array[] = []; let size = 0;
    for await (const chunk of response.body) { size += chunk.length; if (size > 2000000) throw new Error('Transit response too large'); chunks.push(chunk); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  }
  private async refresh<T>(cache: Cached<T>, ttl: number, load: () => Promise<T>) {
    if (cache.pending) return cache.pending;
    if (this.now() - cache.attemptedAt < ttl) return;
    cache.attemptedAt = this.now();
    cache.pending = (async () => {
      try { cache.value = await load(); cache.checkedAt = this.now(); }
      catch { /* Keep the last known snapshot; age controls whether it can be shown. */ }
      finally { cache.pending = undefined; }
    })();
    return cache.pending;
  }
  async live(feed: TransitFeed): Promise<TransitLive> {
    const byProvider = new Map(feed.routes.map(r => [r.providerId, r.id]));
    await Promise.all([
      this.refresh(this.vehicles, 15000, async () => rows(await this.get('GetMapVehiclePoints?isPublicMap=true'), 250).flatMap(v => {
        const routeId = byProvider.get(Number(v.RouteID));
        const lon = Number(v.Longitude), lat = Number(v.Latitude), age = Number(v.Seconds);
        if (!routeId || !numberId(v.VehicleID) || v.IsOnRoute !== true || ![lon, lat, age].every(Number.isFinite) || age < 0 || age > 90 || lon < -78.7 || lon > -78.3 || lat < 37.9 || lat > 38.2) return [];
        // UVA's TimeStamp currently carries an inconsistent UTC offset. The
        // provider's Seconds age is used instead of treating a future fix as live.
        return [{ id: String(v.VehicleID), name: text(v.Name, 50), routeId, latitude: lat, longitude: lon,
          heading: Number.isFinite(Number(v.Heading)) ? ((Number(v.Heading) % 360) + 360) % 360 : 0,
          updatedAt: new Date(this.now() - age * 1000).toISOString(), delayed: v.IsDelayed === true }];
      })),
      this.refresh(this.routeStates, 60000, async () => rows(await this.get('GetRoutesForMapWithScheduleWithEncodedLine?isDispatch=false'), 100).flatMap(r => {
        const routeId = byProvider.get(Number(r.RouteID));
        return routeId && r.IsVisibleOnMap === true && typeof r.IsRunning === 'boolean' ? [{ routeId, running: r.IsRunning, description: text(r.InfoText, 500) }] : [];
      })),
    ]);
    const status = !this.vehicles.checkedAt ? 'unavailable' : this.now() - this.vehicles.checkedAt > 30000 ? 'stale' : 'live';
    return { status, checkedAt: this.vehicles.checkedAt ? new Date(this.vehicles.checkedAt).toISOString() : null,
      vehicles: this.vehicles.value.filter(v => this.now() - Date.parse(v.updatedAt) <= 90000 && feed.routes.some(r => r.id === v.routeId)),
      routes: this.now() - this.routeStates.checkedAt <= 120000 ? this.routeStates.value : [],
      routesCheckedAt: this.routeStates.checkedAt ? new Date(this.routeStates.checkedAt).toISOString() : null };
  }
  async stopArrivals(feed: TransitFeed, stopId: string): Promise<TransitArrivals> {
    const stop = feed.stops.find(s => s.id === stopId);
    if (stop?.providerId === undefined) return { status: 'unavailable', checkedAt: null, arrivals: [] };
    const cache = this.arrivals.get(stop.providerId) ?? entry<TransitArrivals['arrivals']>([]);
    this.arrivals.set(stop.providerId, cache);
    // The map is bounded by the current catalog; drop old stop keys after a refresh.
    const allowed = new Set(feed.stops.map(s => s.providerId));
    for (const key of this.arrivals.keys()) if (!allowed.has(key)) this.arrivals.delete(key);
    await this.refresh(cache, 15000, async () => rows(await this.get(`GetStopArrivalTimes?stopIds=${stop.providerId}&version=2`), 100).flatMap(r => {
      const route = feed.routes.find(route => route.providerId === r.RouteId);
      // RouteStopId is the GTFS stop suffix; StopId is the shared physical stop.
      const atStop = feed.stops.find(s => s.gtfsStopId === `TL-${r.RouteStopId}` && s.providerId === stop.providerId);
      if (!route || !atStop || !Array.isArray(r.Times) || r.Times.length > 100) return [];
      return rows(r.Times, 100).flatMap(t => {
        const when = dotNetTime(t.EstimateTime);
        if (t.IsDeparted === true || !numberId(t.VehicleId) || !Number.isFinite(when) || when < this.now() - 20000 || when > this.now() + 7200000) return [];
        return [{ routeId: route.id, stopId: atStop.id, vehicleId: String(t.VehicleId), arrivesAt: new Date(when).toISOString(), arriving: t.IsArriving === true }];
      });
    }));
    const status = !cache.checkedAt ? 'unavailable' : this.now() - cache.checkedAt > 30000 ? 'stale' : 'live';
    return { status, checkedAt: cache.checkedAt ? new Date(cache.checkedAt).toISOString() : null,
      arrivals: this.now() - cache.checkedAt > 90000 ? [] : cache.value.filter(a => Date.parse(a.arrivesAt) >= this.now() - 15000).sort((a, b) => Date.parse(a.arrivesAt) - Date.parse(b.arrivesAt)).slice(0, 12) };
  }
}

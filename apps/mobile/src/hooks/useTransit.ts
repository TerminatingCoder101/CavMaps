import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { apiGet, apiRequest } from '../lib/api';
import { cache } from '../services/campus';
import { isTransitCatalog, isTransitLive, isTransitArrivals, type TransitCatalog, type TransitLive, type TransitArrivals } from '../lib/transit';
import type { Cached } from '../services/cache';

const EMPTY_LIVE: TransitLive = { status: 'unavailable', checkedAt: null, routesCheckedAt: null, vehicles: [], routes: [] };
const EMPTY_ARRIVALS: TransitArrivals = { status: 'unavailable', checkedAt: null, arrivals: [] };
export function useTransit(enabled: boolean, stopId: string | null) {
  const [catalog, setCatalog] = useState<TransitCatalog | null>(null);
  const [live, setLive] = useState<TransitLive>(EMPTY_LIVE);
  const [arrivals, setArrivals] = useState<TransitArrivals>(EMPTY_ARRIVALS);
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(Date.now());
  const refresh = useCallback(() => setRevision(n => n + 1), []);

  useEffect(() => {
    if (!enabled) { setLive(EMPTY_LIVE); return; }
    let disposed = false, busy = false;
    let saved: Cached<TransitCatalog> | null = null;
    const controller = new AbortController();
    const update = async (force = false) => {
      if (busy || disposed || AppState.currentState !== 'active') return;
      busy = true;
      try {
        if (force || !saved || Date.now() - Date.parse(saved.checkedAt) > 300000) {
          const response = await apiRequest('/v1/transit/catalog', { signal: controller.signal, headers: saved?.etag ? { 'If-None-Match': saved.etag } : {} });
          if (disposed) return;
          if (response.status === 304 && saved) saved = { ...saved, checkedAt: new Date().toISOString() };
          else {
            if (!response.ok) throw new Error('Transit data unavailable');
            const data: unknown = await response.json(); if (!isTransitCatalog(data)) throw new Error('Invalid transit data');
            saved = { data, checkedAt: new Date().toISOString(), etag: response.headers.get('etag') ?? undefined };
          }
          if (disposed) return;
          setCatalog(saved.data); await cache.write('transit', saved);
        }
        const snapshot = await apiGet<unknown>('/v1/transit/live', controller.signal);
        if (!isTransitLive(snapshot)) throw new Error('Invalid live transit');
        if (!disposed && AppState.currentState === 'active') { setLive(snapshot); setOffline(false); }
      } catch { if (!disposed) { setOffline(true); setLive(old => ({ ...old, status: old.checkedAt ? 'stale' : 'unavailable' })); } }
      finally { busy = false; if (!disposed) { setLoading(false); setNow(Date.now()); } }
    };
    setLoading(true);
    void (async () => {
      saved = await cache.read('transit', isTransitCatalog);
      if (disposed) return;
      if (saved) setCatalog(saved.data);
      await update();
    })();
    const timer = setInterval(() => { setNow(Date.now()); void update(); }, 15000);
    const state = AppState.addEventListener('change', value => {
      if (value === 'active') { setNow(Date.now()); void update(true); }
      else setLive(old => ({ ...old, status: 'stale', vehicles: [] }));
    });
    return () => { disposed = true; controller.abort(); clearInterval(timer); state.remove(); };
  }, [enabled, revision]);

  useEffect(() => {
    setArrivals(EMPTY_ARRIVALS);
    if (!enabled || !stopId) return;
    let disposed = false, busy = false;
    const controller = new AbortController();
    const update = async () => {
      if (busy || disposed || AppState.currentState !== 'active') return;
      busy = true;
      try {
        const data = await apiGet<unknown>(`/v1/transit/stops/${encodeURIComponent(stopId)}/arrivals`, controller.signal);
        if (!isTransitArrivals(data)) throw new Error('Invalid arrivals');
        if (!disposed && AppState.currentState === 'active') setArrivals(data);
      } catch { if (!disposed) setArrivals(old => ({ ...old, status: old.checkedAt ? 'stale' : 'unavailable' })); }
      finally { busy = false; }
    };
    void update();
    const timer = setInterval(() => void update(), 15000);
    const state = AppState.addEventListener('change', value => { if (value === 'active') void update(); else setArrivals(EMPTY_ARRIVALS); });
    return () => { disposed = true; controller.abort(); clearInterval(timer); state.remove(); };
  }, [enabled, stopId, revision]);
  return { catalog, loading, offline, refresh, now,
    live: { ...live, status: live.checkedAt && now - Date.parse(live.checkedAt) > 30000 ? 'stale' as const : live.status,
      vehicles: live.vehicles.filter(v => now - Date.parse(v.updatedAt) <= 90000),
      routes: live.routesCheckedAt && now - Date.parse(live.routesCheckedAt) <= 120000 ? live.routes : [] },
    arrivals: { ...arrivals, status: arrivals.checkedAt && now - Date.parse(arrivals.checkedAt) > 30000 ? 'stale' as const : arrivals.status,
      arrivals: arrivals.checkedAt && now - Date.parse(arrivals.checkedAt) > 90000 ? [] : arrivals.arrivals.filter(a => Date.parse(a.arrivesAt) >= now - 15000) },
  };
}

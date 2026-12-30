import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { useTransit } from '../src/hooks/useTransit';
import { apiGet, apiRequest } from '../src/lib/api';
import { cache } from '../src/services/campus';

jest.mock('../src/services/campus', () => ({ cache: { read: jest.fn(), write: jest.fn() } }));
const now = Date.parse('2026-10-02T16:00:00Z');
const timestamp = new Date(now).toISOString();
const catalog = { version: 1, source: 'Test', timezone: 'America/New_York', fetchedAt: timestamp, routes: [], stops: [], shapes: [] };
const live = { status: 'live', checkedAt: timestamp, routesCheckedAt: timestamp,
  vehicles: [{ id: '1', name: 'Bus', routeId: 'gold', longitude: -78.51, latitude: 38.03, heading: 0, updatedAt: timestamp }],
  routes: [{ routeId: 'gold', running: true, description: '' }] };
const arrivals = (stopId: string) => ({ status: 'live', checkedAt: timestamp,
  arrivals: [{ routeId: 'gold', stopId, vehicleId: '1', arrivesAt: new Date(now + 600000).toISOString(), arriving: false }] });
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise(resolveValue => { resolve = resolveValue; });
  return { promise, resolve };
}
const listeners = new Set<(state: AppStateStatus) => void>();
async function changeState(state: AppStateStatus) {
  await act(async () => { AppState.currentState = state; listeners.forEach(listener => listener(state)); });
}
beforeEach(() => {
  jest.useFakeTimers({ now }); jest.clearAllMocks(); listeners.clear(); AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.add(listener); return { remove: () => { listeners.delete(listener); } };
  });
  jest.mocked(cache.read).mockResolvedValue(null); jest.mocked(cache.write).mockResolvedValue(undefined);
  jest.mocked(apiRequest).mockResolvedValue({ ok: true, status: 200, json: async () => catalog, headers: { get: () => null } } as unknown as Response);
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test('background responses stay hidden; resume refreshes and disconnected snapshots expire', async () => {
  const positions = deferred(), predictions = deferred();
  jest.mocked(apiGet).mockImplementation(path => (path.endsWith('/live') ? positions.promise : predictions.promise) as never);
  const { result, unmount } = await renderHook(() => useTransit(true, 'a'));
  await act(async () => {});
  await changeState('background');
  await act(async () => { positions.resolve(live); predictions.resolve(arrivals('a')); });
  expect(result.current.live.vehicles).toHaveLength(0);
  expect(result.current.arrivals.arrivals).toHaveLength(0);
  jest.mocked(apiGet).mockImplementation(async path => (path.endsWith('/live') ? live : arrivals('a')) as never);
  await changeState('active');
  expect(result.current.live.vehicles).toHaveLength(1);
  expect(result.current.arrivals.arrivals).toHaveLength(1);
  jest.mocked(apiGet).mockRejectedValue(new Error('Offline'));
  await act(async () => { await jest.advanceTimersByTimeAsync(135000); });
  expect(result.current.offline).toBe(true);
  expect(result.current.live.status).toBe('stale');
  expect(result.current.live.vehicles).toHaveLength(0);
  expect(result.current.live.routes).toHaveLength(0);
  expect(result.current.arrivals.arrivals).toHaveLength(0);
  expect(cache.write).toHaveBeenCalledWith('transit', expect.objectContaining({ data: catalog }));
  expect(jest.mocked(cache.write).mock.calls.every(([name]) => name === 'transit')).toBe(true);
  await unmount();
});

test('switching stops ignores the previous stop’s late arrival response', async () => {
  const first = deferred(), second = deferred();
  jest.mocked(apiGet).mockImplementation(path => (path.endsWith('/live') ? Promise.resolve(live) : path.includes('/a/') ? first.promise : second.promise) as never);
  const { result, rerender, unmount } = await renderHook((props: { stopId: string }) => useTransit(true, props.stopId), { initialProps: { stopId: 'a' } });
  await act(async () => {});
  await rerender({ stopId: 'b' });
  await act(async () => { second.resolve(arrivals('b')); });
  await act(async () => { first.resolve(arrivals('a')); });
  expect(result.current.arrivals.arrivals.map(a => a.stopId)).toEqual(['b']);
  await unmount();
});

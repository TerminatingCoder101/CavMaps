import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ReminderList, ReminderPicker, type Reminders } from './BusReminders';
import { matchingArrival, reminderId } from '../lib/busReminder';
import { MAP_UI as UI } from '../lib/theme';
import type { TransitCatalog, TransitRoute, TransitStop, TransitLive, TransitArrivals } from '../lib/transit';

export function TransitPanel({ catalog, live, arrivals, reminders, loading, offline, now, routeId, stopId, onRoute, onStop, onWalk, onClose, onRetry }: {
  reminders: Reminders;
  catalog: TransitCatalog | null; live: TransitLive; arrivals: TransitArrivals;
  loading: boolean; offline: boolean; now: number; routeId: string | null; stopId: string | null;
  onRoute: (route: TransitRoute | null) => void; onStop: (stop: TransitStop | null) => void;
  onWalk: (stop: TransitStop) => void; onClose: () => void; onRetry: () => void;
}) {
  const route = catalog?.routes.find(r => r.id === routeId);
  const stop = catalog?.stops.find(s => s.id === stopId);
  const routes = [...(catalog?.routes ?? [])].sort((a, b) => {
    const running = (id: string) => live.routes.some(r => r.routeId === id && r.running) ? 0 : 1;
    return running(a.id) - running(b.id) || a.longName.localeCompare(b.longName);
  });
  const routeStops = route?.stopIds.flatMap(id => { const stop = catalog?.stops.find(s => s.id === id); return stop ? [stop] : []; }) ?? [];
  const staleFeed = catalog && now - Date.parse(catalog.fetchedAt) > 7 * 86400000;
  return <View>
    <View style={styles.headingRow}>
      <View style={{ flex: 1 }}><Text style={styles.heading}>{stop ? 'Stop arrivals' : route ? route.longName : 'UTS buses'}</Text><Text style={styles.secondary}>University Transit Service · fare-free</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel="Close UTS" style={styles.close} onPress={onClose}><Ionicons name="close" size={23} color={UI.secondary} /></Pressable>
    </View>
    <View style={styles.status}><View style={[styles.dot, { backgroundColor: live.status === 'live' && !offline ? UI.green : UI.warning }]} /><Text style={styles.secondary}>{offline ? 'Offline · saved route map' : live.status === 'live' ? `${live.vehicles.length} bus${live.vehicles.length === 1 ? '' : 'es'} reporting · updates every 15 sec` : live.status === 'stale' ? 'Bus positions may be out of date' : 'Live bus positions unavailable'}</Text></View>
    {live.checkedAt && <Text style={styles.timestamp}>Positions checked {new Date(live.checkedAt).toLocaleTimeString()}</Text>}
    {staleFeed && <Text style={styles.warning}>Route data is more than a week old. Check UVA’s tracker for changes.</Text>}
    {(offline || !catalog) && <Pressable accessibilityRole="button" onPress={onRetry} style={styles.action}><Text style={styles.link}>Retry UTS connection</Text></Pressable>}
    {loading && !catalog && <ActivityIndicator color={UI.blue} style={{ marginVertical: 24 }} />}
    <ReminderList reminders={reminders} now={now} />
    {stop ? <>
      <Pressable accessibilityRole="button" onPress={() => onStop(null)} style={styles.action}><Text style={styles.link}>‹ {route ? route.longName : 'All routes'}</Text></Pressable>
      <Text style={styles.subheading}>{stop.name}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`Walk to ${stop.name}`} onPress={() => onWalk(stop)} style={styles.primary}><Ionicons name="walk" size={23} color="#FFF" /><Text style={styles.primaryText}>Walk to this stop</Text></Pressable>
      <Text style={styles.section}>Upcoming buses</Text>
      {arrivals.status !== 'live' && <Text style={styles.warning}>{arrivals.status === 'stale' ? 'Last known predictions · refresh before relying on these times.' : 'Live predictions are unavailable for this stop.'}</Text>}
      {arrivals.arrivals.length ? arrivals.arrivals.map((a, index) => {
        const busRoute = catalog?.routes.find(r => r.id === a.routeId);
        const minutes = Math.max(0, Math.ceil((Date.parse(a.arrivesAt) - now) / 60000));
        return <View key={`${a.stopId}-${a.routeId}-${a.vehicleId}-${index}`}>
          <View style={styles.row}>
          <View style={[styles.line, { backgroundColor: busRoute?.color ?? UI.blue }]} />
          <View style={{ flex: 1 }}><Text style={styles.title}>{busRoute?.longName ?? 'UTS bus'}</Text><Text style={styles.secondary}>{busRoute?.description || 'Live prediction'} · Bus {a.vehicleId}</Text></View>
          <Text style={styles.eta}>{a.arriving || minutes === 0 ? 'Due' : `${minutes} min`}</Text>
          </View>
          {!offline && arrivals.status === 'live' && !reminders.items.some(item => matchingArrival(item, arrivals.arrivals) === a || item.identifier === reminderId(a)) &&
            <ReminderPicker arrival={a} route={busRoute?.longName ?? 'UTS bus'} stop={stop.name} now={now} reminders={reminders} />}
        </View>;
      }) : <Text style={styles.secondary}>No upcoming live arrivals reported. This does not confirm that service has ended.</Text>}
      {arrivals.checkedAt && <Text style={styles.timestamp}>Arrivals checked {new Date(arrivals.checkedAt).toLocaleTimeString()}</Text>}
    </> : route ? <>
      <Pressable accessibilityRole="button" onPress={() => onRoute(null)} style={styles.action}><Text style={styles.link}>‹ All UTS routes</Text></Pressable>
      {!!route.description && <Text style={styles.warning}>{live.routes.find(r => r.routeId === route.id)?.description || route.description}</Text>}
      <Text style={styles.section}>Stops · tap for arrivals</Text>
      {routeStops.map((s, index) => <Pressable accessibilityRole="button" accessibilityLabel={`Arrivals at ${s.name}`} key={s.id} onPress={() => onStop(s)} style={styles.row}>
        <View style={[styles.stopDot, { borderColor: route.color }]} /><View style={{ flex: 1 }}><Text style={styles.title}>{s.name}</Text><Text style={styles.secondary}>Stop {index + 1}</Text></View><Ionicons name="chevron-forward" size={17} color={UI.secondary} />
      </Pressable>)}
    </> : <>
      <Text style={styles.section}>Routes</Text>
      {routes.map(r => {
        const state = live.routes.find(s => s.routeId === r.id);
        const buses = live.vehicles.filter(v => v.routeId === r.id).length;
        return <Pressable accessibilityRole="button" accessibilityLabel={`Show ${r.longName}${r.description ? `, ${r.description}` : ''}`} key={r.id} onPress={() => onRoute(r)} style={styles.row}>
          <View style={[styles.line, { backgroundColor: r.color }]} /><View style={{ flex: 1 }}><Text style={styles.title}>{r.longName}</Text><Text style={styles.secondary}>{state?.description || r.description || 'UTS route'}</Text><Text style={styles.timestamp}>{state ? state.running ? 'Provider reports service active' : 'Not currently running' : 'Service status unavailable'}{buses ? ` · ${buses} bus${buses === 1 ? '' : 'es'}` : ''}</Text></View><Ionicons name="chevron-forward" size={17} color={UI.secondary} />
        </Pressable>;
      })}
    </>}
    <Pressable accessibilityRole="link" accessibilityLabel="Open official UVA transit tracker" style={styles.action} onPress={() => { void Linking.openURL('https://uva.transloc.com/').catch(() => {}); }}><Text style={styles.link}>Official UVA tracker ↗</Text></Pressable>
    <Text style={styles.timestamp}>Routes and schedules: UVA / TransLoc. Service can change for breaks, events, and detours. UVA Ride requests are available in the official TransLoc app.</Text>
  </View>;
}

const styles = StyleSheet.create({
  headingRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', marginTop: 8 },
  heading: { color: UI.text, fontSize: 27, fontWeight: '700', letterSpacing: -0.5 },
  subheading: { color: UI.text, fontSize: 21, fontWeight: '600', marginBottom: 14 },
  secondary: { color: UI.secondary, fontSize: 13, lineHeight: 19 },
  timestamp: { color: UI.secondary, fontSize: 11, lineHeight: 16, marginTop: 5 },
  close: { width: 44, height: 44, backgroundColor: UI.card, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 16 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  section: { color: UI.text, fontSize: 20, fontWeight: '600', marginTop: 22, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: UI.separator },
  line: { width: 7, alignSelf: 'stretch', borderRadius: 4, minHeight: 36 },
  stopDot: { width: 15, height: 15, borderRadius: 8, borderWidth: 3 },
  title: { color: UI.text, fontSize: 16, fontWeight: '600', marginBottom: 4 },
  eta: { color: UI.text, fontSize: 21, fontWeight: '600' },
  warning: { color: UI.warning, fontSize: 13, lineHeight: 19, marginVertical: 10 },
  action: { minHeight: 44, justifyContent: 'center', marginTop: 9 },
  link: { color: UI.blue, fontSize: 15 },
  primary: { flexDirection: 'row', gap: 9, backgroundColor: '#287DE0', borderRadius: 15, minHeight: 50, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#FFF', fontSize: 16, fontWeight: '600' },
});

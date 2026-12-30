import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { MAP_UI as UI } from '../lib/theme';
import { adjustReminder, alertTime, cancelReminder, clock, leadTimes, pendingReminders, scheduleBusReminder, type Arrival, type LeadTime } from '../lib/busReminder';
import { apiGet } from '../lib/api';
import { remoteEnabled } from '../lib/busReminder';
import { isTransitArrivals, type TransitArrivals } from '../lib/transit';

export function useBusReminders(openStop: string | null, arrivals: TransitArrivals) {
  const [items, setItems] = useState<Awaited<ReturnType<typeof pendingReminders>>>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const refresh = useCallback(async () => {
    try {
      const next = await pendingReminders();
      setItems(old => !old.length && !next.length ? old : next);
    }
    catch { setError('Could not load bus reminders.'); }
  }, []);
  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => sub.remove();
  }, [refresh]);

  const hasPush = items.some(item => item.identifier.startsWith('push:'));
  useEffect(() => {
    if (!hasPush) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active' && !writing.current) void refresh();
    }, 15000);
    return () => clearInterval(timer);
  }, [hasPush, refresh]);

  // Reuse the visible stop's live feed. Keep tracking other saved stops even
  // when the transit panel is closed, without polling if there are no alerts.
  const visible = useRef(arrivals);
  visible.current = arrivals;
  useEffect(() => {
    const local = items.filter(i => !i.identifier.startsWith('push:'));
    if (!local.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    let checking = false;
    async function check() {
      if (checking || signal.aborted || AppState.currentState !== 'active') return;
      checking = true;
      const stops = new Set(local.map(i => i.stopId).filter((id): id is string => typeof id === 'string'));
      const feeds = new Map<string, TransitArrivals>();
      await Promise.all([...stops].map(async id => {
        try {
          const feed = id === openStop ? visible.current :
            await apiGet<unknown>(`/v1/transit/stops/${encodeURIComponent(id)}/arrivals`, signal);
          if (isTransitArrivals(feed)) feeds.set(id, feed);
        } catch { /* Keep the last alarm during a network outage. */ }
      }));
      if (signal.aborted || writing.current || AppState.currentState !== 'active') {
        checking = false;
        return;
      }
      writing.current = true;
      setBusy(true);
      try {
        let changed = false;
        for (const item of local) {
          const feed = typeof item.stopId === 'string' && feeds.get(item.stopId);
          if (item.at <= Date.now() || (feed && await adjustReminder(item, feed))) changed = true;
        }
        if (changed) await refresh();
      } catch { setError('Could not adjust a bus reminder. Check live arrivals.'); }
      finally { writing.current = false; checking = false; setBusy(false); }
    }
    void check();
    const timer = setInterval(check, 15000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [items, openStop, arrivals.checkedAt, refresh]);

  async function update(action: () => Promise<string | null | void>) {
    if (writing.current) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      const message = await action();
      if (message) setError(message);
      else await refresh();
    } catch { setError('Could not update this reminder. Please try again.'); }
    finally { writing.current = false; setBusy(false); }
  }
  return { items, error, busy, update };
}

export type Reminders = ReturnType<typeof useBusReminders>;

export function ReminderList({ reminders, now }: { reminders: Reminders; now: number }) {
  const pending = reminders.items.filter(item => item.at > now);
  return <>
    {reminders.error && <Text accessibilityRole="alert" style={styles.warning}>{reminders.error}</Text>}
    {pending.length > 0 && <Text style={styles.heading}>My bus reminders</Text>}
    {pending.map(item => <View key={item.identifier} style={styles.card}>
      <View style={{ flex: 1 }}>
        <Text style={styles.title}>{item.label}</Text>
        <Text style={styles.note}>Alert at {clock(item.at)} · {item.detail}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`Cancel reminder for ${item.label} at ${clock(item.at)}`}
        disabled={reminders.busy} style={styles.button}
        onPress={() => void reminders.update(() => cancelReminder(item.identifier))}>
        <Text style={styles.link}>Cancel</Text>
      </Pressable>
    </View>)}
  </>;
}

export function ReminderPicker({ arrival, route, stop, now, reminders }: {
  arrival: Arrival; route: string; stop: string; now: number; reminders: Reminders;
}) {
  const [open, setOpen] = useState(false);
  const remaining = Math.max(now, Date.now());
  if (arrival.arriving || alertTime(arrival, 2) <= remaining) return null;
  function select(minutes: LeadTime) {
    setOpen(false);
    void reminders.update(() => scheduleBusReminder(arrival, route, stop, minutes));
  }
  return <View>
    <Pressable accessibilityRole="button" accessibilityLabel={`Remind me about ${route} bus ${arrival.vehicleId}`}
      accessibilityState={{ expanded: open }} style={styles.button} onPress={() => setOpen(!open)}>
      <Ionicons name="notifications-outline" size={17} color={UI.blue} />
      <Text style={styles.link}>Remind me</Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={UI.blue} />
    </Pressable>
    {open && <View style={styles.menu}>
      <Text style={styles.note}>{remoteEnabled
        ? 'CavMaps tracks this bus even when closed. Your stop, bus and push token are saved temporarily for this alert.'
        : 'Adjusts to live predictions while CavMaps is open. Otherwise, the last saved alert time applies.'}</Text>
      {leadTimes.map(minutes => {
        const at = alertTime(arrival, minutes);
        const late = at <= remaining;
        return <Pressable key={minutes} accessibilityRole="button" accessibilityLabel={`${minutes} minutes before arrival`}
          disabled={late || reminders.busy} style={[styles.option, late && { opacity: 0.45 }]} onPress={() => select(minutes)}>
          <Text style={styles.title}>{minutes} min before</Text>
          <Text style={styles.note}>{late ? 'Passed' : clock(at)}</Text>
        </Pressable>;
      })}
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  heading: { fontSize: 17, fontWeight: '600', color: UI.text, marginTop: 16 },
  card: { backgroundColor: UI.card, borderRadius: 14, padding: 12, marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 14, fontWeight: '600', color: UI.text },
  note: { color: UI.secondary, fontSize: 13, lineHeight: 18 },
  warning: { color: UI.warning, marginVertical: 8 },
  button: { minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center', alignSelf: 'flex-start' },
  link: { color: UI.blue, fontSize: 15, fontWeight: '500' },
  menu: { padding: 12, borderRadius: 14, backgroundColor: UI.card },
  option: { minHeight: 44, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' },
});

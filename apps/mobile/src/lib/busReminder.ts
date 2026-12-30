import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { API_URL, apiPost } from './api';
import type { TransitArrivals } from './transit';

export type Arrival = TransitArrivals['arrivals'][number];
export const leadTimes = [2, 5, 10, 15] as const;
export type LeadTime = typeof leadTimes[number];
const channelId = 'bus-arrivals';
const endpoint = '/v1/transit/reminders';
const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
export const remoteEnabled = process.env.EXPO_PUBLIC_BUS_PUSH === 'true' &&
  Constants.executionEnvironment !== 'storeClient' && API_URL.startsWith('https://');
const tokenKey = 'bus-token-' + projectId;
type RemoteRow = { id:string; stop:string; route:string; vehicle:string; minutes:LeadTime;
  eta:string; stopName:string; routeName:string };

export function reminderId(a: Arrival) {
  return `uts:${a.stopId}:${a.routeId}:${a.vehicleId}:${Date.parse(a.arrivesAt)}`;
}

export function alertTime(a: Arrival, minutes: LeadTime) {
  return Date.parse(a.arrivesAt) - minutes * 60000;
}

export function clock(ms: number) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export async function scheduleBusReminder(a: Arrival, route: string, stop: string, minutes: LeadTime) {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(channelId, {
      name: 'Bus arrivals', importance: Notifications.AndroidImportance.HIGH, sound: 'default',
    });
  }
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return 'Enable notifications for CavMaps in Settings to set a reminder.';

  // The permission prompt may have stayed open past the selected time.
  const at = alertTime(a, minutes);
  if (a.arriving || at <= Date.now()) return 'That reminder time has passed. Choose a shorter lead time.';
  if (remoteEnabled) {
    if (!projectId) return 'This build is missing its Expo project ID.';
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await SecureStore.setItemAsync(tokenKey, token);
    await apiPost(endpoint, { token, stop:a.stopId, route:a.routeId, vehicle:a.vehicleId,
      minutes, eta:Date.parse(a.arrivesAt) });
    return null;
  }
  await writeReminder(reminderId(a), a, route, stop, minutes);
  return null;
}

async function writeReminder(identifier: string, a: Arrival, route: string, stop: string, minutes: LeadTime) {
  const at = alertTime(a, minutes);
  const eta = clock(Date.parse(a.arrivesAt));
  const immediate = a.arriving || at <= Date.now();
  // An immediate notification doesn't replace a pending alarm on Android.
  if (immediate) await Notifications.cancelScheduledNotificationAsync(identifier);
  await Notifications.scheduleNotificationAsync({
    identifier,
    content: {
      title: `${route} · ${stop}`,
      body: a.arriving ? `Bus ${a.vehicleId} is arriving now.` : `Bus ${a.vehicleId} is expected at ${eta}. Check live arrivals for changes.`,
      sound: 'default',
      data: { channelId, stop, route, vehicle: a.vehicleId, stopId: a.stopId, routeId: a.routeId, at, minutes, eta },
    },
    trigger: immediate ? { channelId } : { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at), channelId },
  });
}

export async function pendingReminders() {
  const requests = await Notifications.getAllScheduledNotificationsAsync();
  const items = requests.flatMap(({ identifier, content: { data } }) =>
    data?.channelId === channelId && typeof data.at === 'number' && data.at > Date.now()
      ? [{ identifier, at: data.at, stopId: data.stopId, routeId: data.routeId, vehicle: data.vehicle,
          stop: String(data.stop), route: String(data.route), minutes: data.minutes,
          label: `${data.route} · Bus ${data.vehicle} · ${data.stop}`,
          detail: `${data.minutes} min before ${data.eta}` }]
      : []);
  const token = remoteEnabled && await SecureStore.getItemAsync(tokenKey);
  if (token) {
    const rows = await apiPost<RemoteRow[]>(endpoint+'/list', { token });
    for (const r of rows) {
      const eta = Date.parse(r.eta);
      items.push({identifier:'push:'+r.id, at:eta-r.minutes*60000, stopId:r.stop, routeId:r.route,
        vehicle:r.vehicle, stop:r.stopName, route:r.routeName, minutes:r.minutes,
        label:`${r.routeName} · Bus ${r.vehicle} · ${r.stopName}`,
        detail:`${r.minutes} min before ${clock(eta)} · Live push`});
    }
  }
  return items.sort((a, b) => a.at - b.at);
}

export async function cancelReminder(identifier:string) {
  if (!identifier.startsWith('push:')) return Notifications.cancelScheduledNotificationAsync(identifier);
  const token = await SecureStore.getItemAsync(tokenKey);
  await apiPost(endpoint+'/cancel', { token, id:identifier.slice(5) });
}

type Reminder = Awaited<ReturnType<typeof pendingReminders>>[number];

// TransLoc can list more than one pass of the same bus at a stop.
export function matchingArrival(item: Reminder, predictions: Arrival[]) {
  if (!leadTimes.some(value => value === item.minutes)) return;
  const previous = item.at + Number(item.minutes) * 60000;
  const difference = (a: Arrival) => Math.abs(Date.parse(a.arrivesAt) - previous);
  return predictions.filter(a => a.stopId === item.stopId && a.routeId === item.routeId && a.vehicleId === item.vehicle)
    .sort((a, b) => difference(a) - difference(b))[0];
}

export async function adjustReminder(item: Reminder, feed: TransitArrivals) {
  if (item.at <= Date.now() || feed.status !== 'live' || !feed.checkedAt ||
      Date.now() - Date.parse(feed.checkedAt) > 30000) return false;
  const a = matchingArrival(item, feed.arrivals);
  const minutes = leadTimes.find(value => value === item.minutes);
  if (!a || !minutes || Date.parse(a.arrivesAt) < Date.now() ||
      (!a.arriving && item.at === alertTime(a, minutes))) return false;
  // Reusing the request identifier replaces the scheduled alert in place.
  await writeReminder(item.identifier, a, item.route, item.stop, minutes);
  return true;
}

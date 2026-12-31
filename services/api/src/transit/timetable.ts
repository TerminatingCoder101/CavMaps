import type { TransitFeed, TransitTrip } from '@cavmaps/types';

function parts(time: number, timezone: string) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(time).map(p => [p.type, p.value]));
}
export function serviceDayStart(date: string, timezone: string): number {
  // GTFS service-day time is measured from local noon minus 12 hours, including
  // the daylight-saving transition days (not an assumed 24-hour local day).
  const year = Number(date.slice(0, 4)), month = Number(date.slice(4, 6)), day = Number(date.slice(6, 8));
  const noon = Date.UTC(year, month - 1, day, 12); let guess = noon;
  for (let i = 0; i < 2; i++) {
    const p = parts(guess, timezone);
    guess += noon - Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  }
  return guess - 12 * 3600000;
}
export function serviceActive(feed: TransitFeed, serviceId: string, date: string): boolean {
  const exception = feed.exceptions.find(e => e.serviceId === serviceId && e.date === date);
  if (exception) return exception.added;
  const service = feed.services.find(s => s.id === serviceId);
  const weekday = new Date(`${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6,8)}T12:00:00Z`).getUTCDay();
  return !!service && date >= service.startDate && date <= service.endDate && service.weekdays.includes(weekday);
}
export function serviceDays(feed: TransitFeed, when: number) {
  const p = parts(when, feed.timezone);
  return [-1, 0, 1].map(offset => {
    const date = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + offset)).toISOString().slice(0, 10).replaceAll('-', '');
    return { date, start: serviceDayStart(date, feed.timezone) };
  });
}
export function nextBoarding(feed: TransitFeed, trip: TransitTrip, stopIndex: number, ready: number, days = serviceDays(feed, ready)): { time: number; estimated: boolean } | null {
  let best: { time: number; estimated: boolean } | null = null;
  const stop = trip.stops[stopIndex]; if (!stop?.pickup) return null;
  for (const day of days) {
    if (!serviceActive(feed, trip.serviceId, day.date)) continue;
    if (!trip.frequencies.length) {
      const time = day.start + stop.departure * 1000;
      if (time >= ready && (!best || time < best.time)) best = { time, estimated: false };
    }
    for (const f of trip.frequencies) {
      const offset = stop.departure - trip.stops[0]!.departure;
      const start = day.start + (f.start + offset) * 1000, end = day.start + (f.end + offset) * 1000;
      const headway = f.headway * 1000;
      if (!(headway > 0) || ready >= end) continue;
      const time = f.exact ? start + Math.max(0, Math.ceil((ready - start) / headway)) * headway : Math.max(ready, start) + headway / 2;
      if (time < end && (!best || time < best.time)) best = { time, estimated: !f.exact };
    }
  }
  return best;
}

export const planningWindow = 2 * 3600000;

export function usableSchedule(feed: TransitFeed, now: number) {
  const age = now - Date.parse(feed.fetchedAt);
  return age >= -60000 && age <= 30 * 86400000 && feed.routes.length > 0 &&
    feed.stops.length > 0 && feed.trips.some(t => t.stops.length > 1) &&
    (feed.services.length > 0 || feed.exceptions.some(e => e.added));
}

// Only make network-wide claims. Missing walking links, disabled routes or
// accessibility constraints do not establish that service has ended.
export function scheduleGap(feed: TransitFeed, now: number) {
  const days = serviceDays(feed, now);
  const today = days[1]!;
  let first = Infinity, last = -Infinity;
  for (const trip of feed.trips) {
    const active = serviceActive(feed, trip.serviceId, today.date);
    for (let i = 0; i < trip.stops.length - 1; i++) {
      const stop = trip.stops[i]!;
      if (!stop.pickup) continue;
      const next = nextBoarding(feed, trip, i, now, days);
      if (next && next.time <= now + planningWindow) return null;
      if (!active) continue;
      if (!trip.frequencies.length) {
        const time = today.start + stop.departure * 1000;
        first = Math.min(first, time);
        last = Math.max(last, time);
      }
      for (const f of trip.frequencies) {
        const base = today.start + (stop.departure - trip.stops[0]!.departure) * 1000;
        first = Math.min(first, base + f.start * 1000);
        last = Math.max(last, base + f.end * 1000 - 1);
      }
    }
  }
  return first <= last && (now < first || now > last) ? 'UTS_OUTSIDE_HOURS' : 'UTS_NO_DEPARTURES';
}

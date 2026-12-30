/** Platform-independent foreground navigation math; also consumed by the web app. */
export interface NavigationRoute {
  steps: { instruction: string; maneuver?: string; geometry: { coordinates: number[][] } }[];
}
export interface Fix { longitude: number; latitude: number; accuracy: number | null; timestamp: number }
export interface Progress { step: number; along: number; remaining: number; toNext: number; offRoute: boolean; arrived: boolean; poorGps: boolean }
const rad = Math.PI / 180;
export function meters(a: number[], b: number[]): number {
  const x = (b[0]! - a[0]!) * rad * Math.cos((a[1]! + b[1]!) / 2 * rad);
  const y = (b[1]! - a[1]!) * rad;
  return Math.hypot(x, y) * 6371000;
}
export function routeSegments(route: NavigationRoute) {
  let total = 0;
  const segments: { a: number[]; b: number[]; start: number; length: number; step: number }[] = [];
  route.steps.forEach((step, index) => {
    const points = step.geometry.coordinates;
    for (let i = 1; i < points.length; i++) {
      const length = meters(points[i - 1]!, points[i]!);
      if (length < 0.01) continue;
      segments.push({ a: points[i - 1]!, b: points[i]!, start: total, length, step: index });
      total += length;
    }
  });
  return { segments, total };
}
export function updateProgress(route: NavigationRoute, fix: Fix, previous?: Progress, now = Date.now()): Progress {
  const { segments, total } = routeSegments(route);
  const initial: Progress = previous ?? { step: 0, along: 0, remaining: total, toNext: 0, offRoute: false, arrived: false, poorGps: false };
  if (initial.arrived) return initial;
  if (!Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude) || fix.accuracy == null || !Number.isFinite(fix.accuracy) || !Number.isFinite(fix.timestamp) || fix.accuracy > 35 || fix.accuracy < 0 || now - fix.timestamp > 15000) return { ...initial, poorGps: true };
  const p = [fix.longitude, fix.latitude];
  let best: { distance: number; along: number; step: number } | undefined;
  for (const segment of segments) {
    // Limit matching to the nearby route corridor to avoid jumping across loops.
    if (segment.start + segment.length < initial.along - 25 || segment.start > initial.along + 100) continue;
    const scale = Math.cos(fix.latitude * rad);
    const dx = (segment.b[0]! - segment.a[0]!) * scale, dy = segment.b[1]! - segment.a[1]!;
    const px = (p[0]! - segment.a[0]!) * scale, py = p[1]! - segment.a[1]!;
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
    const projection = [segment.a[0]! + (segment.b[0]! - segment.a[0]!) * t, segment.a[1]! + dy * t];
    const distance = meters(p, projection);
    const along = segment.start + segment.length * t;
    if (along > initial.along + 100) continue;
    if (!best || distance < best.distance - 0.5) best = { distance, along, step: segment.step };
  }
  if (!best || best.distance > 35) return { ...initial, poorGps: false, offRoute: true };
  const along = Math.max(initial.along, best.along);
  const current = segments.find(s => s.start + s.length > along + 2) ?? segments.at(-1)!;
  const step = Math.max(initial.step, current.step);
  const stepEnd = segments.filter(s => s.step === step).at(-1)!;
  const end = segments.at(-1)!.b;
  const arrived = total - along < 12 && meters(p, end) < 15;
  return { step: arrived ? route.steps.length - 1 : step, along, remaining: Math.max(0,total-along),
    toNext: Math.max(0,stepEnd.start+stepEnd.length-along), offRoute:false, arrived, poorGps:false };
}
export function stepView(route: NavigationRoute, step: number) {
  const coords = route.steps[step]?.geometry.coordinates ?? [];
  const a = coords[0];
  const b = coords.find(p => a && meters(a,p)>1);
  const heading = a && b ? (Math.atan2((b[0]!-a[0]!) * Math.cos(a[1]! * rad), b[1]!-a[1]!) / rad + 360) % 360 : 0;
  return { coordinate:a, heading };
}
export function streetViewLink(coordinate: number[], heading = 0) {
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${coordinate[1]},${coordinate[0]}&heading=${Math.round(heading)}`;
}

/** Require sustained, accurate deviation; throttle retries after provider failures. */
export class RerouteGate {
  private since: number | undefined;
  private count = 0;
  private lastAttempt = -Infinity;
  shouldReroute(progress: Progress, now = Date.now()): boolean {
    if (progress.poorGps || !progress.offRoute || progress.arrived) { this.since=undefined;this.count=0;return false; }
    this.since ??= now;this.count++;
    if(this.count<3 || now-this.since<5000 || now-this.lastAttempt<30000)return false;
    this.lastAttempt=now;this.since=undefined;this.count=0;return true;
  }
}

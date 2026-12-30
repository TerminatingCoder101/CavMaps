import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, renameSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { DATA, PROCESSED, writeJson } from './paths.js';
import { parseGtfs } from './gtfs-parser.js';

const GTFS_URL = 'https://uva.transloc.com/Secure/Admin/Reports/GTFSDownload.aspx';
const ROUTES_URL = 'https://uva.transloc.com/Services/JSONPRelay.svc/GetRoutesForMapWithScheduleWithEncodedLine?isDispatch=false';
async function download(url: string, limit: number) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: 'error', headers: { 'Cache-Control': 'no-cache' } });
  if (!response.ok || !response.body) throw new Error('UVA transit feed is unavailable. The previous import was preserved.');
  const chunks: Uint8Array[] = []; let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length; if (length > limit) { throw new Error('Transit feed exceeds the download limit'); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
export async function ingestGtfs(): Promise<void> {
  const offline = process.argv.includes('--offline');
  const zipPath = resolve(DATA, 'transit/uva-gtfs.zip');
  const catalogPath = resolve(DATA, 'transit/public-routes.json');
  const [zip, catalog] = offline ? [readFileSync(zipPath), readFileSync(catalogPath)] :
    await Promise.all([download(GTFS_URL, 10000000), download(ROUTES_URL, 2000000)]);
  const staging = mkdtempSync(resolve(tmpdir(), 'cavmaps-gtfs-'));
  try {
    const archive = resolve(staging, 'feed.zip'); writeFileSync(archive, zip);
    const entries = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8', maxBuffer: 1000000, timeout: 10000 }).split(/\r?\n/);
    const required = ['agency.txt','routes.txt','stops.txt','trips.txt','shapes.txt','stop_times.txt'];
    if (required.some(file => !entries.includes(file))) throw new Error('Incomplete GTFS archive');
    const files: Record<string, string> = {};
    // Read only known members; never extract paths supplied by the ZIP archive.
    for (const name of [...required,'calendar.txt','calendar_dates.txt','frequencies.txt']) if (entries.includes(name)) {
      files[name] = execFileSync('unzip', ['-p', archive, name], { encoding: 'utf8', maxBuffer: 16000000, timeout: 10000 });
    }
    const fetchedAt = offline ? JSON.parse(readFileSync(resolve(PROCESSED, 'transit.json'), 'utf8')).fetchedAt : new Date().toISOString();
    const feed = parseGtfs(files, JSON.parse(catalog.toString('utf8')), fetchedAt);
    mkdirSync(PROCESSED, { recursive: true }); mkdirSync(resolve(DATA, 'transit'), { recursive: true });
    const staged = resolve(PROCESSED, 'transit.json.tmp'); writeJson(staged, feed);
    // One canonical snapshot keeps route geometry, stops, calendars and trips consistent.
    renameSync(staged, resolve(PROCESSED, 'transit.json'));
    writeFileSync(zipPath, zip); writeFileSync(catalogPath, catalog);
    writeJson(resolve(PROCESSED, 'bus_routes.json'), feed.routes);
    writeJson(resolve(PROCESSED, 'bus_stops.geojson'), { type: 'FeatureCollection', features: feed.stops.map(s => ({ type: 'Feature', id: s.id, geometry: s.position, properties: { ...s, position: undefined } })) });
    writeJson(resolve(PROCESSED, 'bus_shapes.geojson'), { type: 'FeatureCollection', features: feed.shapes.map(s => {
      const route = feed.routes.find(r => r.id === s.routeId)!;
      return { type: 'Feature', id: `shape-${s.routeId}-${s.id}`, geometry: { type: 'LineString', coordinates: s.coordinates }, properties: { routeId: s.routeId, shortName: route.shortName, longName: route.longName, color: route.color } };
    }) });
    console.log(`UTS: ${feed.routes.length} public routes, ${feed.stops.length} stops, ${feed.shapes.length} shapes, ${feed.trips.length} trips. ${offline ? 'Reused original feed timestamp.' : 'Fresh official feed downloaded.'}`);
  } finally { rmSync(staging, { recursive: true, force: true }); }
}

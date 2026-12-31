import { readFileSync, existsSync } from 'node:fs';
import { createPool } from '../src/connection.mjs';
import { importCampus, importLandmarks } from '../src/import-campus.mjs';
const names={buildings:'buildings.geojson',entrances:'entrances.geojson',paths:'paths.geojson',bike:'bike.geojson',roads:'roads.geojson',parking:'parking.geojson',pois:'pois.geojson',busRoutes:'bus_routes.json',busStops:'bus_stops.geojson',busShapes:'bus_shapes.geojson',searchIndex:'search_index.json'};
const landmarksOnly=process.argv.includes('--landmarks-only');
const data=Object.fromEntries(Object.entries(names).filter(([key])=>!landmarksOnly || key==='pois' || key==='searchIndex').map(([key,file])=>[key,JSON.parse(readFileSync(new URL('../../../data/processed/'+file,import.meta.url),'utf8'))]));
const transitFile=new URL('../../../data/processed/transit.json',import.meta.url);
if(!landmarksOnly && existsSync(transitFile))data.transit=JSON.parse(readFileSync(transitFile,'utf8'));
const pool=createPool(process.env.DATABASE_IMPORT_URL);
const client=await pool.connect();
try {
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(672492)");
  if(landmarksOnly) await importLandmarks(client,data);
  else await importCampus(client,data);
  await client.query('COMMIT');
  console.log(landmarksOnly ? 'Landmarks imported and legacy room placeholders removed.' : 'Campus import committed. Existing rows are updated; absent rows are preserved for administrator review.');
} catch {
  await client.query('ROLLBACK');
  console.error('Campus import rejected. Check source data geometry, required fields, relationships and database privileges. No partial import was committed.');
  process.exitCode=1;
} finally {client.release();await pool.end();}

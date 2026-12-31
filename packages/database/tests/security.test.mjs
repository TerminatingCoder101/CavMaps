import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { postgis } from '@electric-sql/pglite-postgis';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { importCampus, importLandmarks } from '../src/import-campus.mjs';
import { readCampus, readerRoleQuery } from '../src/campus.mjs';

test('real PostgreSQL/PostGIS migrations enforce roles, RLS, validation and audit isolation', async () => {
  const db = new PGlite({ extensions: { postgis, pg_trgm } });
  try {
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
    for (const file of readdirSync(new URL('../sql/',import.meta.url)).sort()) {
      await db.exec(readFileSync(new URL('../sql/'+file,import.meta.url),'utf8'));
    }
    await db.exec(`INSERT INTO buildings(id,name,centroid) VALUES('test','Test building',ST_SetSRID(ST_Point(-78.5,38.03),4326));
      INSERT INTO construction(id,name,geometry,type,start_date,end_date,affected_modes,severity,source) VALUES
      ('active','Closed path',ST_GeomFromText('POLYGON((-78.51 38.03,-78.50 38.03,-78.50 38.04,-78.51 38.04,-78.51 38.03))',4326),'construction',now()-interval '1 hour',now()+interval '1 hour',ARRAY['walk'],'closed','test'),
      ('future','Future path',ST_GeomFromText('POLYGON((-78.51 38.03,-78.50 38.03,-78.50 38.04,-78.51 38.04,-78.51 38.03))',4326),'construction',now()+interval '1 day',now()+interval '2 days',ARRAY['walk'],'closed','test');`);
    for (const role of ['anon','authenticated','cavmaps_reader']) {
      await db.exec(`SET SESSION AUTHORIZATION ${role}`);
      assert.equal((await db.query(readerRoleQuery)).rows[0].safe,role==='cavmaps_reader');
      assert.equal((await db.query('SELECT id FROM buildings')).rows.length,1);
      assert.deepEqual((await db.query('SELECT id FROM construction')).rows.map(r=>r.id),['active']);
      for (const table of ['buildings','entrances','network_edges','parking','poi','bus_routes','bus_stops','bus_route_stops','bus_shapes','construction','search_documents','transit_feeds']) {
        for (const statement of [`INSERT INTO ${table} DEFAULT VALUES`,`UPDATE ${table} SET ${table==='bus_route_stops'?'sequence=0':'id=id'}`,`DELETE FROM ${table}`,`TRUNCATE ${table}`]) {
          await assert.rejects(db.exec(statement),/permission denied|row-level security/);
        }
      }
      await assert.rejects(db.exec('SELECT * FROM private.audit_log'),/permission denied/);
      await assert.rejects(db.exec('SELECT * FROM graph_edges'),/permission denied/);
      await assert.rejects(db.exec('ALTER TABLE buildings DISABLE ROW LEVEL SECURITY'),/owner|permission denied/);
      await assert.rejects(db.exec('SET ROLE cavmaps_editor'),/permission denied/);
      await db.exec("SET SESSION AUTHORIZATION 'postgres'; RESET ROLE");
    }
    // Prove RLS itself blocks writes even if table grants are accidentally widened.
    await db.exec('GRANT INSERT,UPDATE,DELETE ON buildings TO anon; SET ROLE anon;');
    await assert.rejects(db.exec("INSERT INTO buildings(id,name,centroid) VALUES('attack','Attack',ST_SetSRID(ST_Point(0,0),4326))"),/row-level security/);
    assert.equal((await db.query("UPDATE buildings SET name='Attack' RETURNING id")).rows.length,0);
    assert.equal((await db.query('DELETE FROM buildings RETURNING id')).rows.length,0);
    await db.exec('RESET ROLE; REVOKE INSERT,UPDATE,DELETE ON buildings FROM anon; SET ROLE cavmaps_editor;');
    await db.exec("UPDATE buildings SET name='Edited' WHERE id='test'");
    await assert.rejects(db.exec("INSERT INTO buildings(id,name,centroid) VALUES('invalid','Invalid',ST_SetSRID(ST_Point(181,91),4326))"),/check constraint/);
    await assert.rejects(db.exec("UPDATE construction SET end_date=start_date"),/check constraint/);
    await assert.rejects(db.exec("UPDATE construction SET affected_modes=ARRAY['flying']"),/check constraint/);
    await assert.rejects(db.exec('DELETE FROM private.audit_log'),/permission denied/);
    await db.exec('RESET ROLE');
    assert.ok((await db.query('SELECT id FROM private.audit_log')).rows.length>=4);
    const unsecured = await db.query("SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN ('buildings','construction','network_edges','graph_edges') AND NOT relrowsecurity");
    assert.equal(unsecured.rows.length,0);
  } finally { await db.close(); }
});

test('actual campus import round-trips through PostGIS without losing access restrictions',async()=>{
  const db=new PGlite({extensions:{postgis,pg_trgm}});
  try {
    for(const file of readdirSync(new URL('../sql/',import.meta.url)).sort()) await db.exec(readFileSync(new URL('../sql/'+file,import.meta.url),'utf8'));
    const files={buildings:'buildings.geojson',entrances:'entrances.geojson',paths:'paths.geojson',bike:'bike.geojson',roads:'roads.geojson',parking:'parking.geojson',pois:'pois.geojson',busRoutes:'bus_routes.json',busStops:'bus_stops.geojson',busShapes:'bus_shapes.geojson',searchIndex:'search_index.json'};
    const data=Object.fromEntries(Object.entries(files).map(([key,file])=>[key,JSON.parse(readFileSync(new URL('../../../data/processed/'+file,import.meta.url),'utf8'))]));
    data.transit=JSON.parse(readFileSync(new URL('../../../data/processed/transit.json',import.meta.url),'utf8'));
    await db.exec('SET ROLE cavmaps_editor');
    const room={id:'verified',kind:'room',title:'Test',position:data.searchIndex[0].position};
    await importCampus(db,{searchIndex:[room,{...room,id:'legacy',subtitle:'Room (placeholder until UVA indoor data)'}]});
    await importLandmarks(db,data);
    assert.deepEqual((await db.query("SELECT id FROM search_documents WHERE kind='room'")).rows,[{id:'verified'}]);
    assert.equal((await db.query("SELECT id FROM poi WHERE name='Scott Stadium'")).rows.length,1);
    await db.exec("DELETE FROM search_documents WHERE id='verified'; RESET ROLE");
    await importCampus(db,data);
    await db.exec('SET ROLE cavmaps_reader');
    const restored=await readCampus(db);
    assert.deepEqual(restored.transit,data.transit);
    for(const key of Object.keys(files)) assert.equal(key==='busRoutes'||key==='searchIndex' ? restored[key].length : restored[key].features.length,key==='busRoutes'||key==='searchIndex'?data[key].length:data[key].features.length,key);
    const restricted=data.bike.features.find(f=>f.properties.bicycle==='no');
    if(restricted) assert.equal(restored.bike.features.find(f=>f.id===restricted.id).properties.bicycle,'no');
  } finally {await db.close();}
});

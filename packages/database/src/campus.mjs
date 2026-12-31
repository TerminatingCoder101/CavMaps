// Fixed SQL only. No client input is interpolated into identifiers or SQL.
export const campusQueries = {
  buildings: `SELECT id, jsonb_build_object('type','Feature','id',id,'geometry',ST_AsGeoJSON(footprint)::jsonb,'properties',jsonb_build_object('id',id,'name',name,'abbreviation',abbreviation,'centroid',ST_AsGeoJSON(centroid)::jsonb,'wheelchair',wheelchair,'source',source)) AS feature FROM public.buildings ORDER BY id`,
  entrances: `SELECT id, jsonb_build_object('type','Feature','id',id,'geometry',ST_AsGeoJSON(position)::jsonb,'properties',jsonb_build_object('id',id,'name',name,'buildingId',building_id,'accessible',accessible,'entrance',entrance_type,'source',source)) AS feature FROM public.entrances ORDER BY id`,
  parking: `SELECT id, jsonb_build_object('type','Feature','id',id,'geometry',ST_AsGeoJSON(geometry)::jsonb,'properties',jsonb_build_object('id',id,'name',name,'kind',kind,'capacity',capacity,'accessible',accessible)) AS feature FROM public.parking ORDER BY id`,
  pois: `SELECT id, jsonb_build_object('type','Feature','id',id,'geometry',ST_AsGeoJSON(position)::jsonb,'properties',jsonb_build_object('id',id,'name',name,'kind',kind,'source',source)) AS feature FROM public.poi ORDER BY id`,
  busStops: `SELECT s.id, jsonb_build_object('type','Feature','id',s.id,'geometry',ST_AsGeoJSON(s.position)::jsonb,'properties',jsonb_build_object('id',s.id,'name',s.name,'gtfsStopId',s.gtfs_stop_id,'wheelchairBoarding',s.wheelchair_boarding,'routeIds',COALESCE((SELECT jsonb_agg(route_id) FROM public.bus_route_stops WHERE stop_id=s.id),'[]'))) AS feature FROM public.bus_stops s ORDER BY s.id`,
  busShapes: `SELECT id, jsonb_build_object('type','Feature','id',id,'geometry',ST_AsGeoJSON(geometry)::jsonb,'properties',public_properties || jsonb_build_object('routeId',route_id)) AS feature FROM public.bus_shapes ORDER BY id`,
};
// Fetch shared ways once. Preserve the same id order within each mode.
const networkQuery = `SELECT modes_walk, modes_bike, modes_drive,
  jsonb_build_object('type','Feature','id',id,'geometry',ST_AsGeoJSON(geometry)::jsonb,'properties',routing_tags) AS feature
  FROM public.network_edges WHERE modes_walk OR modes_bike OR modes_drive ORDER BY id`;
export async function readCampus(client) {
  const data = {};
  for (const [name, sql] of Object.entries(campusQueries)) {
    data[name] = { type: 'FeatureCollection', features: (await client.query(sql)).rows.map(r => r.feature) };
  }
  const network = (await client.query(networkQuery)).rows;
  for (const [layer, column] of [['paths','modes_walk'],['bike','modes_bike'],['roads','modes_drive']]) {
    data[layer] = { type: 'FeatureCollection', features: network.filter(row => row[column]).map(row => row.feature) };
  }
  data.busRoutes = (await client.query(`SELECT id, gtfs_route_id AS "gtfsRouteId", short_name AS "shortName", long_name AS "longName", color, text_color AS "textColor", route_type AS type, active FROM public.bus_routes WHERE active ORDER BY id`)).rows;
  data.searchIndex = (await client.query(`SELECT id,kind,title,subtitle,building_id AS "buildingId",room_number AS "roomNumber",route_id AS "routeId",ST_AsGeoJSON(position)::jsonb AS position,1 AS score FROM public.search_documents ORDER BY id`)).rows;
  data.manifest = { generatedAt: new Date().toISOString(), source: 'PostGIS' };
  data.transit = (await client.query("SELECT payload FROM public.transit_feeds WHERE id='uva'")).rows[0]?.payload ?? null;
  return data;
}
export const closuresQuery = `SELECT id,name,ST_AsGeoJSON(geometry)::jsonb AS geometry,affected_modes AS "affectedModes",severity,description,start_date AS "startsAt",end_date AS "endsAt",last_updated AS "updatedAt" FROM public.construction WHERE start_date <= now() AND end_date > now() ORDER BY id LIMIT 501`;

export const readerRoleQuery = `SELECT NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb AND pg_has_role(current_user,'cavmaps_reader','member') AND NOT pg_has_role(current_user,'cavmaps_editor','member') AND NOT has_schema_privilege(current_user,'public','CREATE') AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p','v') AND has_table_privilege(current_user,oid,'INSERT,UPDATE,DELETE,TRUNCATE')) AND NOT EXISTS(SELECT FROM pg_class WHERE relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND relnamespace='public'::regnamespace) AS safe FROM pg_roles WHERE rolname=current_user`;

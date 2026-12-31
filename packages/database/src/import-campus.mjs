const routingFields = ['osmId','highway','name','oneWay','oneway','oneway:bicycle','surface','stairs','footway','foot','bicycle','access','motor_vehicle','motorcar','vehicle','indoor','wheelchair','barrier','accessible'];
const geometry = "ST_SetSRID(ST_GeomFromGeoJSON((j->'geometry')::text),4326)";
const rows = "FROM jsonb_array_elements($1::jsonb) j";
const prop = key => `j->'properties'->>'${key}'`;
// Import only into known tables; all data travels as a parameter.
export async function importCampus(client, data) {
  if (data.transit) {
    await client.query("INSERT INTO public.transit_feeds(id,fetched_at,payload) VALUES('uva',$1,$2::jsonb) ON CONFLICT(id) DO UPDATE SET fetched_at=excluded.fetched_at,payload=excluded.payload", [data.transit.fetchedAt,JSON.stringify(data.transit)]);
  }
  const put = async (sql, records) => { if (records.length) await client.query(sql, [JSON.stringify(records)]); };
  const features = key => data[key]?.features ?? [];
  await put(`INSERT INTO public.buildings(id,name,abbreviation,centroid,footprint,wheelchair,source) SELECT ${prop('id')},${prop('name')},${prop('abbreviation')},ST_SetSRID(ST_GeomFromGeoJSON((j->'properties'->'centroid')::text),4326),ST_Multi(${geometry}),${prop('wheelchair')},COALESCE(${prop('source')},'osm') ${rows} ON CONFLICT(id) DO UPDATE SET name=excluded.name,abbreviation=excluded.abbreviation,centroid=excluded.centroid,footprint=excluded.footprint,wheelchair=excluded.wheelchair,updated_at=now()`, features('buildings'));
  await put(`INSERT INTO public.entrances(id,building_id,position,accessible,entrance_type,source) SELECT ${prop('id')},${prop('buildingId')},${geometry},COALESCE((${prop('accessible')})::boolean,false),${prop('entrance')},COALESCE(${prop('source')},'osm') ${rows} ON CONFLICT(id) DO UPDATE SET building_id=excluded.building_id,position=excluded.position,accessible=excluded.accessible,entrance_type=excluded.entrance_type,updated_at=now()`, features('entrances'));
  const network = new Map();
  for (const [layer, mode] of [['paths','walk'],['bike','bike'],['roads','drive']]) for (const f of features(layer)) {
    const id = String(f.id);
    const entry = network.get(id) ?? {id,geometry:f.geometry,properties:Object.fromEntries(routingFields.filter(k=>f.properties[k]!==undefined).map(k=>[k,f.properties[k]])),walk:false,bike:false,drive:false};
    entry[mode]=true; network.set(id,entry);
  }
  await put(`INSERT INTO public.network_edges(id,geometry,length_m,modes_walk,modes_bike,modes_drive,routing_tags) SELECT j->>'id',${geometry},ST_Length((${geometry})::geography),(j->>'walk')::boolean,(j->>'bike')::boolean,(j->>'drive')::boolean,j->'properties' ${rows} ON CONFLICT(id) DO UPDATE SET geometry=excluded.geometry,length_m=excluded.length_m,modes_walk=excluded.modes_walk,modes_bike=excluded.modes_bike,modes_drive=excluded.modes_drive,routing_tags=excluded.routing_tags,updated_at=now()`, [...network.values()]);
  await put(`INSERT INTO public.parking(id,name,kind,geometry,capacity) SELECT ${prop('id')},${prop('name')},${prop('kind')},${geometry},(${prop('capacity')})::integer ${rows} ON CONFLICT(id) DO UPDATE SET name=excluded.name,kind=excluded.kind,geometry=excluded.geometry,capacity=excluded.capacity,updated_at=now()`, features('parking'));
  await put(`INSERT INTO public.poi(id,name,kind,position,source) SELECT ${prop('id')},${prop('name')},${prop('kind')},${geometry},COALESCE(${prop('source')},'osm') ${rows} ON CONFLICT(id) DO UPDATE SET name=excluded.name,kind=excluded.kind,position=excluded.position,updated_at=now()`, features('pois'));
  await put(`INSERT INTO public.bus_routes(id,gtfs_route_id,short_name,long_name,color,text_color,route_type,active) SELECT j->>'id',j->>'gtfsRouteId',j->>'shortName',j->>'longName',j->>'color',j->>'textColor',(j->>'type')::integer,(j->>'active')::boolean ${rows} ON CONFLICT(id) DO UPDATE SET short_name=excluded.short_name,long_name=excluded.long_name,color=excluded.color,text_color=excluded.text_color,route_type=excluded.route_type,active=excluded.active,updated_at=now()`,data.busRoutes ?? []);
  await put(`INSERT INTO public.bus_stops(id,gtfs_stop_id,code,name,position,wheelchair_boarding) SELECT ${prop('id')},${prop('gtfsStopId')},${prop('code')},${prop('name')},${geometry},(${prop('wheelchairBoarding')})::smallint ${rows} ON CONFLICT(id) DO UPDATE SET name=excluded.name,code=excluded.code,position=excluded.position,wheelchair_boarding=excluded.wheelchair_boarding,updated_at=now()`,features('busStops'));
  for (const f of features('busStops')) {
    await client.query('DELETE FROM public.bus_route_stops WHERE stop_id=$1',[f.properties.id]);
    await client.query('INSERT INTO public.bus_route_stops(route_id,stop_id) SELECT unnest($1::text[]),$2 ON CONFLICT DO NOTHING',[f.properties.routeIds ?? [],f.properties.id]);
  }
  await put(`INSERT INTO public.bus_shapes(id,route_id,gtfs_shape_id,geometry,public_properties) SELECT j->>'id',${prop('routeId')},j->>'id',${geometry},jsonb_build_object('shortName',${prop('shortName')},'longName',${prop('longName')},'color',${prop('color')}) ${rows} ON CONFLICT(id) DO UPDATE SET route_id=excluded.route_id,geometry=excluded.geometry,public_properties=excluded.public_properties`,features('busShapes'));
  await put(`INSERT INTO public.search_documents(id,kind,title,subtitle,building_id,room_number,route_id,position,search_text) SELECT j->>'id',j->>'kind',j->>'title',j->>'subtitle',j->>'buildingId',j->>'roomNumber',j->>'routeId',ST_SetSRID(ST_GeomFromGeoJSON((j->'position')::text),4326),concat_ws(' ',j->>'title',j->>'subtitle',j->>'roomNumber') ${rows} ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,title=excluded.title,subtitle=excluded.subtitle,building_id=excluded.building_id,room_number=excluded.room_number,route_id=excluded.route_id,position=excluded.position,search_text=excluded.search_text`,data.searchIndex ?? []);
}

// Run inside the caller's import transaction. Never prune unrelated absent rows.
export async function importLandmarks(client, {pois, searchIndex}) {
  const features = pois.features.filter(f => f.properties.kind === 'landmark' && f.properties.id.startsWith('landmark-'));
  const ids = new Set(features.map(f => f.properties.id));
  const docs = searchIndex.filter(s => s.kind === 'landmark' && ids.has(s.id));
  if (!docs.some(s => s.id === 'landmark-way-242316963' && s.title === 'Scott Stadium') ||
      new Set(docs.map(s => s.id)).size !== ids.size) throw new Error('Rebuild landmarks first');
  await importCampus(client, {pois:{features}, searchIndex:docs});
  await client.query("DELETE FROM public.search_documents WHERE kind='room' AND subtitle='Room (placeholder until UVA indoor data)'");
}

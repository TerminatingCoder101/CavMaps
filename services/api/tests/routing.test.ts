import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoutingEngine } from '../src/routing/engine.js';
import { loadDataStore, type DataStore } from '../src/data/store.js';
import { aStar, buildModeGraph, type LineFeature } from '@cavmaps/routing-core';

const line = (id: string, coordinates: number[][], properties = {}): LineFeature => ({
  type: 'Feature', id, geometry: { type: 'LineString', coordinates }, properties,
});
const a = [-78.51, 38.03], b = [-78.509, 38.03], c = [-78.508, 38.03], d = [-78.507, 38.03];
const fc = (features: unknown[] = []) => ({ type: 'FeatureCollection', features });
function fixture(): DataStore {
  return { processedDir: '', buildings: fc(), roads: fc([line('road', [b,c], { highway:'residential' })]),
    paths: fc([line('access-a', [a,b]), line('access-b', [c,d])]),
    bike: fc([line('cycleway', [b,c], { highway:'cycleway' })]),
    parking:fc(), entrances:fc(), pois:fc(), busStops:fc(), busShapes:fc(), busRoutes:[], searchIndex:[], manifest:null };
}
const point = (coordinates: number[]) => ({ type: 'Point' as const, coordinates: coordinates as [number,number] });

test('building-to-building bike routing includes walking access and a riding leg', () => {
  const engine = createRoutingEngine(fixture());
  const origin = point([-78.5101,38.03005]), destination = point([-78.5069,38.03005]);
  const routes = engine.route({ origin, destination, mode:'bike' });
  assert.ok(Array.isArray(routes));
  const r = routes[0]!;
  assert.deepEqual(r.geometry.coordinates[0],origin.coordinates);
  assert.deepEqual(r.geometry.coordinates.at(-1),destination.coordinates);
  assert.ok(r.steps.some(s => s.mode === 'bike'));
  assert.ok(r.steps.some(s => s.instruction.startsWith('Walk your bike')));
  assert.equal(r.steps[0]!.mode,'walk');
  assert.match(r.steps[0]!.instruction,/approximate/);
  assert.equal(r.distanceMeters,r.steps.reduce((sum,s)=>sum+s.distanceMeters,0));
});

test('driving combines pedestrian access with a road leg', () => {
  const routes = createRoutingEngine(fixture()).route({ origin:point(a), destination:point(d), mode:'drive' });
  assert.ok(Array.isArray(routes));
  assert.ok(routes[0]!.steps.some(s=>s.mode==='drive'));
  assert.equal(routes[0]!.steps[0]!.mode,'walk');
});

test('vehicle graphs respect reverse one-way, bicycle exceptions and access restrictions', () => {
  for (const mode of ['bike','drive'] as const) {
    const graph = buildModeGraph([line('oneway',[b,c],{ highway:'residential', oneway:'-1' })],mode).graph;
    const [first,last] = [...graph.nodes.keys()];
    assert.equal(aStar(graph,first!,last!,{mode}),null);
    assert.ok(aStar(graph,last!,first!,{mode}));
  }
  const bike = buildModeGraph([line('contra',[b,c],{ oneway:'yes','oneway:bicycle':'no' })],'bike').graph;
  const ids=[...bike.nodes.keys()];
  assert.ok(aStar(bike,ids[1]!,ids[0]!,{mode:'bike'}));
  assert.equal(buildModeGraph([line('private',[a,b],{access:'private'})],'drive').stats.edges,0);
  assert.equal(buildModeGraph([line('stairs',[a,b],{highway:'steps'})],'bike').stats.edges,0);
});

test('missing transit planner is explicit and malformed coordinates fail cleanly', () => {
  const engine=createRoutingEngine(fixture());
  const transit=engine.route({origin:point(a),destination:point(d),mode:'transit'});
  assert.ok(!Array.isArray(transit)); assert.match(transit.error,/stop times/);
  const invalid=engine.route({origin:point([NaN,38]),destination:point(d),mode:'bike'});
  assert.ok(!Array.isArray(invalid)); assert.equal(invalid.status,400);
});

test('campus data: bike and drive from inside Rice Hall to the Rotunda', () => {
  const store=loadDataStore();
  const origin=store.searchIndex.find(s=>s.kind==='building' && s.title==='Rice Hall');
  const destination=store.searchIndex.find(s=>s.kind==='building' && /Rotunda/.test(s.title));
  assert.ok(origin); assert.ok(destination);
  const engine=createRoutingEngine(store);
  for (const mode of ['walk','bike','drive'] as const) {
    const result=engine.route({origin:{locationId:origin.id},destination:{locationId:destination.id},mode});
    assert.ok(Array.isArray(result),JSON.stringify(result));
    assert.ok(result[0]!.distanceMeters>100);
    assert.ok(result[0]!.steps.some(s=>s.mode===mode));
  }
});

test('bike policy permits outdoor sidewalks but preserves explicit restrictions', () => {
  for (const highway of ['footway', 'pedestrian', 'path', 'crossing']) {
    assert.equal(buildModeGraph([line('sidewalk', [a,b], { highway })], 'bike').stats.edges, 1);
    for (const bicycle of ['no', 'private', 'dismount']) {
      assert.equal(buildModeGraph([line('restricted', [a,b], { highway, bicycle })], 'bike').stats.edges, 0);
    }
  }
  for (const properties of [{ highway:'corridor' }, { highway:'footway', indoor:'yes' }, { highway:'steps' }, { highway:'footway', access:'private' }]) {
    assert.equal(buildModeGraph([line('restricted', [a,b], properties)], 'bike').stats.edges, 0);
  }
});

test('all supported modes name ways at turns and at straight name changes', async () => {
  const { pathToWalkInstructions } = await import('@cavmaps/routing-core');
  for (const mode of ['walk', 'bike', 'drive'] as const) {
    const graph = buildModeGraph([
      line('first', [a,b], { highway:'residential', name:'McCormick Road', surface:'asphalt' }),
      line('second', [b,c], { highway:'residential', name:'University Avenue' }),
      line('third', [c,[-78.508,38.031]], { highway:'residential', name:'Named Way' }),
    ], mode).graph;
    const ids=[...graph.nodes.keys()];
    const path=aStar(graph, ids[0]!, ids.at(-1)!, { mode });
    assert.ok(path);
    const {steps}=pathToWalkInstructions(graph,path,mode);
    assert.match(steps[0]!.instruction,/Follow McCormick Road/);
    assert.match(steps[1]!.instruction,/Follow University Avenue/);
    assert.match(steps[2]!.instruction,/Follow Named Way/);
    assert.equal(steps.slice(0,-1).reduce((sum,s)=>sum+s.distanceMeters,0),path.distanceMeters);
    assert.ok(!steps.some(s=>s.instruction.includes('asphalt')));
  }
});

test('unnamed sidewalk uses an upcoming name as context, not as its own name', async () => {
  const { pathToWalkInstructions } = await import('@cavmaps/routing-core');
  const graph=buildModeGraph([
    line('sidewalk',[a,b],{highway:'footway',footway:'sidewalk',surface:'concrete'}),
    line('road',[b,c],{highway:'residential',name:'McCormick Road'}),
  ]).graph;
  const ids=[...graph.nodes.keys()];
  const path=aStar(graph,ids[0]!,ids.at(-1)!,{mode:'walk'});
  assert.ok(path);
  const {steps}=pathToWalkInstructions(graph,path);
  assert.match(steps[0]!.instruction,/the sidewalk toward McCormick Road/);
  assert.match(steps[1]!.instruction,/Follow McCormick Road/);
  assert.ok(!steps.some(s=>s.instruction.includes('concrete')));
});

test('fastest and shortest optimize independently without corrupting duration totals', async()=>{
  const {createEmptyGraph,addNode,addEdge}=await import('@cavmaps/routing-core');
  const graph=createEmptyGraph();
  for(const id of ['start','short','fast','end'])addNode(graph,{id,lon:-78.5,lat:38.03,kind:'junction'});
  const edge=(id:string,from:string,to:string,distanceMeters:number,baseTravelTimeSeconds:number)=>addEdge(graph,{id,from,to,distanceMeters,baseTravelTimeSeconds,mode:'walk',bidirectional:false,hasStairs:false,hasElevator:false,accessible:true});
  edge('a','start','short',10,20);edge('b','short','end',10,20);
  edge('c','start','fast',20,5);edge('d','fast','end',20,5);
  const fastest=aStar(graph,'start','end',{mode:'walk'});
  const shortest=aStar(graph,'start','end',{mode:'walk',objective:'shortest'});
  assert.equal(fastest?.durationSeconds,10);assert.equal(fastest?.distanceMeters,40);
  assert.equal(shortest?.durationSeconds,40);assert.equal(shortest?.distanceMeters,20);
  const alternative=aStar(graph,'start','end',{mode:'walk',penalizedSegments:new Set(['start>fast','fast>end'])});
  assert.equal(alternative?.durationSeconds,10); // penalties are search costs, not the displayed ETA
});

test('ranking reserves fastest then shortest and labels identical paths honestly',async()=>{
  const {rankRoutes}=await import('../src/routing/alternatives.js');
  const option=(id:string,time:number,distance:number)=>({id,label:id,mode:'walk' as const,durationSeconds:time,distanceMeters:distance,steps:[],geometry:{type:'LineString' as const,coordinates:[[Number(id),0]]}});
  const ranked=rankRoutes([option('1',100,100),option('2',80,150),option('3',120,90),option('4',110,120)]);
  assert.equal(ranked[0]!.durationSeconds,80);assert.equal(ranked[1]!.distanceMeters,90);
  assert.equal(ranked[2]!.durationSeconds,100);assert.equal(ranked[3]!.durationSeconds,110);
  const single=rankRoutes([option('1',10,10)]);
  assert.equal(single.length,2);assert.match(single[1]!.label,/same as fastest/);
  assert.notEqual(single[0]!.id,single[1]!.id);
});

test('multi-goal searches settle improved paths, respect closures and preserve one-way access', async () => {
  const { pathsToGoals } = await import('@cavmaps/routing-core');
  const { graph } = buildModeGraph([
    line('slow', [a,c], { highway:'living_street', oneway:'yes' }),
    line('fast', [a,b,c,d], { highway:'primary', oneway:'yes' }),
  ], 'drive');
  const [start, middle, via, end] = [...graph.nodes.keys()] as [string,string,string,string];
  const goals = [end, via, middle];
  for (const objective of ['fastest','shortest'] as const) {
    const constraints = { mode:'drive' as const, objective, applyConstruction:true };
    const paths = pathsToGoals(graph,start,goals,constraints);
    for (const goal of goals) assert.deepEqual(paths.get(goal), aStar(graph,start,goal,constraints));
  }
  assert.deepEqual(pathsToGoals(graph,start,goals,{mode:'drive'}).get(end)?.nodeIds,[start,via,middle,end]);
  assert.equal(pathsToGoals(graph,end,[start,middle],{mode:'drive'}).size,0);
  const blocked = pathsToGoals(graph,start,goals,{mode:'drive',isBlocked:(_,to)=>to[0]===b[0]});
  assert.deepEqual(blocked.get(end)?.nodeIds,[start,middle,end]);
  assert.equal(blocked.has(via),false);
});

test('unchanged snapshots reuse graphs, changed access tags and closure callbacks take effect', async () => {
  const {refreshRoutingEngine} = await import('../src/routing/engine.js');
  const data = fixture();
  const engine = createRoutingEngine(data);
  const next = structuredClone(data);
  assert.equal(await refreshRoutingEngine(engine,data,next),engine);
  const req = {origin:point(a),destination:point(d),mode:'drive' as const};
  const original = engine.route(req);
  assert.ok(Array.isArray(original));
  assert.ok(!Array.isArray(engine.route(req,()=>true)));
  assert.deepEqual(engine.route(req),original);
  next.roads.features[0] = line('road',[b,c],{highway:'residential',oneway:'-1'});
  const updated = await refreshRoutingEngine(engine,data,next);
  assert.notEqual(updated,engine);
  assert.ok(!Array.isArray(updated.route(req)));
  assert.ok(Array.isArray(updated.route({...req,origin:point(d),destination:point(a)})));
});

test('vehicle radius queries include east-west candidates and exclude outside nodes', async () => {
  const {NodeSpatialIndex} = await import('@cavmaps/routing-core');
  const index = new NodeSpatialIndex();
  index.insert({id:'inside',lon:-78.5044,lat:38.03,kind:'junction'});
  index.insert({id:'outside',lon:-78.504,lat:38.03,kind:'junction'});
  assert.deepEqual(index.within(-78.51,38.03,500).map(hit=>hit.node.id),['inside']);
});

test('stairs-only endpoints remain walkable but cannot serve a wheelchair route', () => {
  const data=fixture();
  data.paths=fc([line('steps',[a,b],{highway:'steps'}),line('path',[b,c])]);
  const engine=createRoutingEngine(data);
  const req={mode:'walk' as const,origin:point(c),destination:point(a),alternatives:true};
  assert.ok(Array.isArray(engine.route(req)));
  for (const accessibility of [{wheelchair:true},{avoidStairs:true}]) {
    assert.ok(!Array.isArray(engine.route({...req,accessibility})));
    assert.ok(Array.isArray(engine.route({...req,accessibility,destination:point(b)})));
  }
});

const stairFree = {mode:'walk' as const, accessibility:{wheelchair:true,avoidStairs:true},alternatives:true};
function accessFixture() {
  const data=fixture();
  const upper=(p:number[])=>[p[0]!,38.0302];
  const box=(id:string,p:number[],dx:number)=>({
    type:'Feature',properties:{id,centroid:point([p[0]!+dx/2,38.0301])},
    geometry:{type:'Polygon',coordinates:[[p,upper(p),upper([p[0]!+dx]),[p[0]!+dx,38.03],p]]},
  });
  data.buildings=fc([box('west',a,-0.0002),box('east',c,0.0002)]);
  data.searchIndex=['west','east'].map((id,i)=>({id,kind:'building',title:id,score:1,
    position:point([i?-78.5079:-78.5101,38.0301])}));
  data.paths=fc([line('low',[a,b,c]),line('high',[upper(a),[-78.509,38.0305],upper(c)])]);
  data.entrances=fc([['west',upper(a)],['east',upper(c)]].map(([buildingId,coordinates])=>({
    properties:{buildingId,source:'uva',accessible:true},geometry:point(coordinates as number[]),
  })));
  return data;
}
const across={...stairFree,origin:{locationId:'west'},destination:{locationId:'east'}};

test('prefer linked accessible doors at both ends, reassess closures and never reuse a blocked route',()=>{
  const engine=createRoutingEngine(accessFixture());
  const result=engine.route(across);
  assert.ok(Array.isArray(result));
  assert.equal(result[0]!.geometry.coordinates[0]![1],38.0302);
  assert.equal(result[0]!.geometry.coordinates.at(-1)![1],38.0302);
  assert.match(result[0]!.accessibility!.notice!,/verified accessible entrance/);
  const detour=engine.route(across,(from,to)=>from[1]!>38.0304||to[1]!>38.0304);
  assert.ok(Array.isArray(detour));
  assert.ok(detour.every(r=>r.geometry.coordinates.every(p=>p[1]===38.03)));
  assert.match(detour[0]!.accessibility!.notice!,/entrance unverified/);
  assert.ok(!Array.isArray(engine.route(across,()=>true)));
  assert.deepEqual(engine.route(across),result);
});

test('legacy OSM main flags cannot verify doors even if linked later',async()=>{
  const {applyTransitSnapshot}=await import('../src/data/store.js');
  const data=accessFixture();
  const doors=data.entrances.features as {properties:Record<string,unknown>}[];
  for(const door of doors) Object.assign(door.properties,{source:'osm',entrance:'main'});
  const snapshot=applyTransitSnapshot(data);
  assert.ok(doors.every(d=>d.properties.accessible===null));
  const routes=createRoutingEngine(snapshot).route(across);
  assert.ok(Array.isArray(routes) && routes.length>0);
  assert.ok(routes.every(r=>r.accessibility?.notice?.includes('unverified') && !r.accessibility.wheelchairFriendly));
  const ordinary=createRoutingEngine(snapshot).route({...across,accessibility:undefined});
  assert.ok(Array.isArray(ordinary) && ordinary.every(r=>!r.accessibility?.wheelchairFriendly));
});

test('disconnected paths, inaccessible buildings and missing metadata fail conservatively',()=>{
  const data=accessFixture();
  data.entrances=fc([]);
  data.paths=fc([line('west',[a,b]),line('east',[c,[-78.5085,38.03]])]);
  assert.ok(!Array.isArray(createRoutingEngine(data).route(across)));
  data.paths=fc([line('low',[a,b,c])]);
  const route=createRoutingEngine(data).route(across);
  assert.ok(Array.isArray(route));
  assert.ok(route.every(r=>!r.accessibility?.wheelchairFriendly && r.accessibility?.notice?.includes('unverified')));
  Object.assign((data.buildings.features[1] as {properties:object}).properties,{wheelchair:'no'});
  assert.ok(!Array.isArray(createRoutingEngine(data).route(across)));
});

test('do not bridge stairs, unmapped gaps, walls, barriers or motor roads',()=>{
  const req={...stairFree,origin:point(a),destination:point(c)};
  for(const tags of [{highway:'steps'},{highway:'primary'},{wheelchair:'no'},{barrier:'fence'},{indoor:'yes'}]){
    const data=fixture();
    data.paths=fc([line('bad',[a,b],tags),line('good',[b,c])]);
    assert.ok(!Array.isArray(createRoutingEngine(data).route(req)));
  }
  const data=fixture();
  data.paths=fc([line('path',[a,c])]);
  assert.ok(!Array.isArray(createRoutingEngine(data).route({...req,origin:point([-78.51004,38.03])})));
  data.buildings=fc([{properties:{id:'wall'},geometry:{type:'Polygon',coordinates:[
    [[-78.5095,38.0299],[-78.5085,38.0299],[-78.5085,38.0301],[-78.5095,38.0301],[-78.5095,38.0299]]
  ]}}]);
  assert.ok(!Array.isArray(createRoutingEngine(data).route(req)));
});

test('campus stair-free routes use mapped outdoor paths at Rotunda, Newcomb and Clemons',()=>{
  const store=loadDataStore(), engine=createRoutingEngine(store);
  const [rotunda,newcomb,clemons]=['The Rotunda','Newcomb Hall','Clemons Library'].map(title=>
    store.searchIndex.find(x=>x.title===title && x.kind==='building')!);
  for(const [from,to] of [[rotunda,newcomb],[newcomb,rotunda],[newcomb,clemons]] as const){
    const result=engine.route({...stairFree,origin:{locationId:from!.id},destination:{locationId:to!.id}});
    assert.ok(Array.isArray(result));
    assert.ok(result.length>=2);
    for(const route of result){
      assert.match(route.accessibility!.notice!,/entrance unverified/);
      assert.ok(!route.steps.some(step=>step.maneuver==='stairs'));
      const coords=route.geometry.coordinates;
      assert.notDeepEqual(coords[0],from!.position.coordinates);
      assert.notDeepEqual(coords.at(-1),to!.position.coordinates);
      const ids=coords.map(p=>`n:${p[0]!.toFixed(5)},${p[1]!.toFixed(5)}`);
      for(let i=1;i<ids.length;i++) assert.ok(engine.walkGraph.outgoing.get(ids[i-1]!)?.some(e=>
        e.to===ids[i] && e.accessible && !e.hasStairs && ['path','pedestrian','footway','crossing'].includes(e.attributes!.roadType!)));
    }
  }
});

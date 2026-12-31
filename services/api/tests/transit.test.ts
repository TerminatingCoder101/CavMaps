import test from 'node:test';
import assert from 'node:assert/strict';
import type { TransitFeed, TransitTrip, GeoPoint } from '@cavmaps/types';
import { haversineMeters } from '@cavmaps/routing-core';
import { parseCsv, parseGtfs, gtfsSeconds } from '../../data-ingestion/src/gtfs-parser.js';
import { nextBoarding, serviceActive, serviceDayStart } from '../src/transit/timetable.js';
import { planTransit } from '../src/transit/planner.js';
import { UtsRealtime } from '../src/transit/realtime.js';
import type { RoutingEngine } from '../src/routing/engine.js';
import { buildApp } from '../src/app.js';
import type { DataStore } from '../src/data/store.js';

const now=Date.parse('2026-10-02T16:00:00Z');
const a:[number,number]=[-78.53,38.03],b:[number,number]=[-78.51,38.03],c:[number,number]=[-78.49,38.03];
const point=(coordinates:[number,number]):GeoPoint=>({type:'Point',coordinates});
function fixture():TransitFeed {
  const routes=[{id:'gold',gtfsRouteId:'TL-67',providerId:67,longName:'Gold',shortName:'Gold',color:'#ffdd00',textColor:'#000000',description:'Daytime',type:3,active:true,stopIds:['stop-TL-1','stop-TL-2']},
    {id:'silver',gtfsRouteId:'TL-58',providerId:58,longName:'Silver',shortName:'Silver',color:'#888888',textColor:'#ffffff',description:'',type:3,active:true,stopIds:['stop-TL-3','stop-TL-4']}];
  const trip=(id:string,routeId:string,stopIds:string[]):TransitTrip=>({id,routeId,serviceId:'weekday',shapeId:id,headsign:'',wheelchairAccessible:0,
    stops:stopIds.map((stopId,i)=>({stopId,arrival:i*600,departure:i*600,pickup:true,dropOff:true})),frequencies:[{start:7*3600,end:22*3600,headway:600,exact:false}]});
  return {version:1,source:'Test GTFS',timezone:'America/New_York',fetchedAt:new Date(now-1000).toISOString(),routes,
    stops:[{id:'stop-TL-1',gtfsStopId:'TL-1',providerId:1,name:'A',position:point(a),wheelchairBoarding:0,routeIds:['gold']},
      {id:'stop-TL-2',gtfsStopId:'TL-2',providerId:2,name:'B',position:point(b),wheelchairBoarding:0,routeIds:['gold']},
      {id:'stop-TL-3',gtfsStopId:'TL-3',providerId:2,name:'B',position:point(b),wheelchairBoarding:0,routeIds:['silver']},
      {id:'stop-TL-4',gtfsStopId:'TL-4',providerId:3,name:'C',position:point(c),wheelchairBoarding:0,routeIds:['silver']}],
    shapes:[{id:'trip-gold',routeId:'gold',coordinates:[a,b]},{id:'trip-silver',routeId:'silver',coordinates:[b,c]}],
    services:[{id:'weekday',weekdays:[1,2,3,4,5],startDate:'20260101',endDate:'20261231'}],exceptions:[],trips:[trip('trip-gold','gold',['stop-TL-1','stop-TL-2']),trip('trip-silver','silver',['stop-TL-3','stop-TL-4'])]};
}
const engine={route(req:{origin:GeoPoint;destination:GeoPoint}) {
  const [x,y]=req.origin.coordinates,[xx,yy]=req.destination.coordinates;
  const distanceMeters=haversineMeters(x,y,xx,yy);
  return [{id:'walk',label:'Walk',mode:'walk',distanceMeters,durationSeconds:distanceMeters/1.2,geometry:{type:'LineString',coordinates:[req.origin.coordinates,req.destination.coordinates]},steps:[]}];
}} as unknown as RoutingEngine;
const json=(value:unknown)=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});

test('GTFS CSV supports quoted commas, escaped quotes, BOM and multiline fields',()=>{
  assert.deepEqual(parseCsv('\uFEFFid,name\r\n1,"O\'Hill, dining"\r\n2,"Say ""hello""\ninside"\r\n'),[{id:'1',name:"O'Hill, dining"},{id:'2',name:'Say "hello"\ninside'}]);
  assert.equal(gtfsSeconds('25:10:00'),90600);
  assert.throws(()=>gtfsSeconds('12:90:00'));
  assert.throws(()=>parseCsv('id,name\n1,"unfinished'));
});

test('GTFS import keeps every public shape variant and hides non-public routes',()=>{
  const files={
    'agency.txt':'agency_timezone\nAmerica/New_York',
    'routes.txt':'route_id,route_long_name,route_type,route_color\nTL-67,Gold,3,ffdd00\nTL-99,Training,3,000000',
    'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nTL-1,A,38.03,-78.53\nTL-2,B,38.03,-78.51',
    'trips.txt':'trip_id,route_id,service_id,shape_id\nt1,TL-67,w,s1\nt2,TL-67,w,s2\nbad,TL-67,w,s2',
    'stop_times.txt':'trip_id,stop_id,arrival_time,departure_time,stop_sequence\nt1,TL-1,00:00:00,00:00:00,1\nt1,TL-2,00:10:00,00:10:00,2\nt2,TL-1,00:00:00,00:00:00,1\nt2,TL-2,00:10:00,00:10:00,2\nbad,TL-1,00:00:00,00:00:00,1\nbad,TL-2,00:10:00,00:10:00,2',
    'shapes.txt':'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\ns1,38.03,-78.53,1\ns1,38.03,-78.51,2\ns2,38.03,-78.53,1\ns2,38.031,-78.52,2\ns2,38.03,-78.51,3',
    'calendar.txt':'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nw,1,1,1,1,1,0,0,20260101,20261231',
    'frequencies.txt':'trip_id,start_time,end_time,headway_secs\nt1,07:00:00,20:00:00,600\nt2,07:00:00,20:00:00,600\nbad,07:00:00,20:00:00,0',
  };
  const result=parseGtfs(files,[{RouteID:67,GtfsId:'TL-67',IsVisibleOnMap:true,Stops:[{GtfsId:'TL-1',AddressID:10,Order:1}]}],new Date(now).toISOString());
  assert.equal(result.routes.length,1);assert.equal(result.trips.length,2);assert.equal(result.shapes.length,2);
  assert.equal(result.stops[0]!.providerId,10);assert.equal(result.stops[0]!.routeIds[0],'route-TL-67');
});

test('service calendars honor exceptions, weekday changes and >24-hour overnight times',()=>{
  const feed=fixture();
  assert.equal(serviceActive(feed,'weekday','20261002'),true);
  assert.equal(serviceActive(feed,'weekday','20261003'),false);
  feed.exceptions=[{serviceId:'weekday',date:'20261002',added:false},{serviceId:'weekday',date:'20261003',added:true}];
  assert.equal(serviceActive(feed,'weekday','20261002'),false);assert.equal(serviceActive(feed,'weekday','20261003'),true);
  feed.exceptions=[];const trip=feed.trips[0]!;trip.frequencies=[];
  trip.stops[0]!.departure=25*3600;trip.stops[1]!.arrival=26*3600;
  const afterMidnight=Date.parse('2026-10-03T04:30:00Z');
  assert.equal(nextBoarding(feed,trip,0,afterMidnight)?.time,Date.parse('2026-10-03T05:00:00Z'));
  assert.equal(serviceDayStart('20260308','America/New_York'),Date.parse('2026-03-08T04:00:00Z'));
  assert.equal(serviceDayStart('20261101','America/New_York'),Date.parse('2026-11-01T05:00:00Z'));
});

test('frequency estimates differ from exact departures and stop at service end',()=>{
  const feed=fixture(),trip=feed.trips[0]!,ready=Date.parse('2026-10-02T12:01:00Z');
  assert.deepEqual(nextBoarding(feed,trip,0,ready),{time:Date.parse('2026-10-02T12:06:00Z'),estimated:true});
  trip.frequencies[0]!.exact=true;
  assert.deepEqual(nextBoarding(feed,trip,0,ready),{time:Date.parse('2026-10-02T12:10:00Z'),estimated:false});
  assert.equal(nextBoarding(feed,trip,0,Date.parse('2026-10-03T03:00:00Z')),null);
});

test('transit planner builds direct and one-transfer trips with real walking connectors',()=>{
  const feed=fixture();
  const direct=planTransit(feed,engine,point(a),point(b),undefined,undefined,now);
  assert.equal(direct[0]?.transfers,0);assert.equal(direct[0]?.mode,'transit');assert.equal(direct[0]?.transitSummary?.estimated,true);
  const transfer=planTransit(feed,engine,point(a),point(c),undefined,undefined,now);
  assert.equal(transfer[0]?.transfers,1);assert.equal(transfer[0]?.steps.filter(s=>s.maneuver==='ride').length,2);
  assert.deepEqual(transfer[0]?.geometry.coordinates[0],a);assert.deepEqual(transfer[0]?.geometry.coordinates.at(-1),c);
  feed.stops[2]!.providerId=999;
  assert.equal(planTransit(feed,engine,point(a),point(c),undefined,undefined,now).length,0);
});

test('closed bus paths, inaccessible/unknown boarding, stale feeds and inactive services cannot produce trips',()=>{
  const feed=fixture();
  assert.equal(planTransit(feed,engine,point(a),point(b),undefined,(_a,_b,mode)=>mode==='transit',now).length,0);
  assert.equal(planTransit(feed,engine,point(a),point(b),{wheelchair:true},undefined,now).length,0);
  assert.equal(planTransit(feed,engine,point(a),point(b),undefined,undefined,now,new Set(['gold'])).length,0);
  feed.exceptions=[{serviceId:'weekday',date:'20261002',added:false}];
  assert.equal(planTransit(feed,engine,point(a),point(b),undefined,undefined,now).length,0);
  feed.exceptions=[];feed.fetchedAt='2025-01-01T00:00:00Z';
  assert.equal(planTransit(feed,engine,point(a),point(b),undefined,undefined,now).length,0);
});

test('live cache coalesces callers, maps GTFS IDs, ages vehicles and handles upstream outages',async()=>{
  let clock=now,calls=0,fail=false;
  const request=(async(url:string|URL|Request)=>{
    calls++;if(fail)throw new Error('provider failed');
    if(String(url).includes('GetMapVehiclePoints'))return json([
      {VehicleID:1,Name:'Bus 1',RouteID:67,IsOnRoute:true,Longitude:a[0],Latitude:a[1],Heading:30,Seconds:10,TimeStamp:'/Date(9999999999999-0600)/'},
      {VehicleID:2,RouteID:67,IsOnRoute:true,Longitude:a[0],Latitude:a[1],Seconds:300},
      {VehicleID:3,RouteID:999,IsOnRoute:true,Longitude:a[0],Latitude:a[1],Seconds:1},
    ]);
    return json([{RouteID:67,IsVisibleOnMap:true,IsRunning:true,InfoText:'Detour'}]);
  }) as typeof fetch;
  const service=new UtsRealtime(request,()=>clock),feed=fixture();
  const [one,two]=await Promise.all([service.live(feed),service.live(feed)]);
  assert.equal(calls,2);assert.equal(one.status,'live');assert.equal(two.vehicles.length,1);
  assert.equal(one.vehicles[0]!.routeId,'gold');assert.equal(one.vehicles[0]!.updatedAt,new Date(now-10000).toISOString());
  fail=true;clock+=45000;const stale=await service.live(feed);assert.equal(stale.status,'stale');assert.equal(stale.vehicles.length,1);
  clock+=100000;const old=await service.live(feed);assert.equal(old.vehicles.length,0);assert.equal(old.routes.length,0);
});

test('arrival requests use physical stop IDs, reject invalid times, expire and retry with backoff',async()=>{
  let clock=now,calls=0;
  const service=new UtsRealtime((async(url:string|URL|Request)=>{
    calls++;assert.match(String(url),/stopIds=1&version=2$/);
    return json([{RouteId:67,RouteStopId:1,Times:[{VehicleId:3,EstimateTime:`/Date(${now+60000})/`,IsArriving:false},{VehicleId:4,EstimateTime:'/Date(1)/'}]}]);
  }) as typeof fetch,()=>clock);
  const feed=fixture();
  const result=await service.stopArrivals(feed,'stop-TL-1');assert.equal(result.arrivals.length,1);assert.equal(result.status,'live');
  await service.stopArrivals(feed,'stop-TL-1');assert.equal(calls,1);
  clock+=120000;assert.equal((await service.stopArrivals(feed,'stop-TL-1')).arrivals.length,0);
});

test('transit API keeps live responses out of HTTP caches and validates stop IDs',async()=>{
  const fc={type:'FeatureCollection' as const,features:[]};
  const store:DataStore={processedDir:'',buildings:fc,roads:fc,paths:fc,bike:fc,parking:fc,entrances:fc,pois:fc,busStops:fc,busShapes:fc,busRoutes:[],searchIndex:[],manifest:null,transit:fixture()};
  const app=await buildApp(store,undefined,{transitRequest:(async()=>json([])) as typeof fetch});
  try {
    const catalog=await app.inject('/v1/transit/catalog');assert.equal(catalog.statusCode,200);assert.ok(catalog.headers.etag);assert.equal(catalog.json().trips,undefined);
    const live=await app.inject('/v1/transit/live');assert.equal(live.statusCode,200);assert.equal(live.headers['cache-control'],'no-store');assert.equal(live.headers.etag,undefined);
    const arrivals=await app.inject('/v1/transit/stops/stop-TL-1/arrivals');assert.equal(arrivals.statusCode,200);assert.equal(arrivals.headers['cache-control'],'no-store');
    assert.equal((await app.inject('/v1/transit/stops/unknown/arrivals')).statusCode,404);
    assert.equal((await app.inject('/v1/transit/stops/%3Cscript%3E/arrivals')).statusCode,400);
  } finally {await app.close();}
});

test('transit diagnostics require schedule, live or closure evidence',async t=>{
  t.mock.method(Date,'now',()=>now);
  const fc={type:'FeatureCollection' as const,features:[]};
  const store:DataStore={processedDir:'',buildings:fc,roads:fc,paths:fc,bike:fc,parking:fc,entrances:fc,pois:fc,busStops:fc,busShapes:fc,busRoutes:[],searchIndex:[],manifest:null};
  const app=await buildApp(store,undefined,{transitRequest:async()=>json([])});
  const trip=async(from=a,to=b)=>app.inject({method:'POST',url:'/v1/route',
    payload:{origin:point(from),destination:point(to),mode:'transit'}});
  try {
    assert.equal((await trip()).json().code,'UTS_SCHEDULE_UNAVAILABLE');
    store.transit={...fixture(),fetchedAt:new Date(now-31*86400000).toISOString()};
    assert.equal((await trip()).statusCode,503);
    store.transit=fixture();
    store.transit.exceptions=[{serviceId:'weekday',date:'20261002',added:false}];
    assert.equal((await trip()).json().code,'UTS_NO_DEPARTURES');
    store.transit=fixture();
    for(const tr of store.transit.trips) tr.frequencies[0]!.end=11*3600;
    assert.equal((await trip()).json().code,'UTS_OUTSIDE_HOURS');
    store.transit=fixture();
    assert.equal((await trip(b,a)).json().code,'UTS_NO_CONNECTION');
    assert.equal((await trip()).statusCode,200);
    t.mock.method(app.uts,'live',async()=>({status:'unavailable',routesCheckedAt:null,routes:[]}));
    assert.equal((await trip(b,a)).json().code,'UTS_LIVE_UNAVAILABLE');
    assert.match((await trip()).json().routes[0].transitSummary.warning,/unavailable/);
    t.mock.method(app.closures,'snapshot',()=>({configured:true,stale:false,closures:[{
      severity:'closed',affectedModes:['transit'],geometry:{type:'Polygon',coordinates:[
        [[-78.521,38.029],[-78.519,38.029],[-78.519,38.031],[-78.521,38.031],[-78.521,38.029]]]}
    }]}));
    assert.equal((await trip()).json().code,'UTS_CLOSURE');
    assert.equal((await trip(b,a)).json().code,'UTS_LIVE_UNAVAILABLE');
  } finally { await app.close(); }
});

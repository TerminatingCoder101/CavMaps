import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { updateProgress, stepView, streetViewLink } from '../../../apps/mobile/src/lib/navigation.ts';
import { registerStreetView } from '../src/routes/street-view.js';
const a=[-78.51,38.03],b=[-78.5095,38.03],c=[-78.5095,38.0305];
const route={steps:[
  {instruction:'Follow first walkway',geometry:{coordinates:[a,b]}},
  {instruction:'Follow second walkway',geometry:{coordinates:[b,c]}},
  {instruction:'Arrive',maneuver:'arrive',geometry:{coordinates:[c]}}
]};
const fix=(p:number[],accuracy=5)=>({longitude:p[0]!,latitude:p[1]!,accuracy,timestamp:10000});

test('live walk advances through steps and arrives without manual intervention',()=>{
  let progress=updateProgress(route,fix(a),undefined,10000);
  assert.equal(progress.step,0);assert.equal(progress.arrived,false);
  const remaining=progress.remaining;
  progress=updateProgress(route,fix(b),progress,10000);
  assert.equal(progress.step,1);assert.ok(progress.remaining<remaining);
  progress=updateProgress(route,fix(c),progress,10000);
  assert.equal(progress.arrived,true);assert.equal(progress.step,2);
  assert.deepEqual(updateProgress(route,fix(c),progress,10000),progress);
});
test('inaccurate, stale and off-route fixes cannot advance route progress',()=>{
  const initial=updateProgress(route,fix(a),undefined,10000);
  for(const candidate of [fix(c,100),{...fix(c),timestamp:-10000}]) {
    const progress=updateProgress(route,candidate,initial,10000);
    assert.equal(progress.poorGps,true);assert.equal(progress.along,initial.along);
  }
  const away=updateProgress(route,fix([-78.515,38.035]),initial,10000);
  assert.equal(away.offRoute,true);assert.equal(away.along,initial.along);
  const recovered=updateProgress(route,fix(b),away,10000);
  assert.equal(recovered.offRoute,false);assert.equal(recovered.step,1);
});
test('route crossings do not jump to later passes',()=>{
  const loop={steps:[{instruction:'loop',geometry:{coordinates:[a,b,c,a,b]}}]};
  const progress=updateProgress(loop,fix(b),undefined,10000);
  assert.ok(progress.remaining>100);assert.equal(progress.arrived,false);
});
test('preview heading and Google Maps link use longitude/latitude correctly',()=>{
  const view=stepView(route,0);
  assert.equal(view.heading,90);
  assert.match(streetViewLink(view.coordinate!,view.heading),/viewpoint=38.03,-78.51&heading=90/);
});
test('image proxy handles missing key, missing coverage, image bytes and provider failures',async()=>{
  const original=process.env.GOOGLE_STREET_VIEW_API_KEY;
  const app=Fastify();
  let status='ZERO_RESULTS';let calls=0;
  registerStreetView(app, (async(url: string|URL|Request)=>{
    calls++;
    if(String(url).includes('/metadata?')) return new Response(JSON.stringify({status}),{status:200,headers:{'content-type':'application/json'}});
    return new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'image/jpeg'}});
  }) as typeof fetch);
  try {
    delete process.env.GOOGLE_STREET_VIEW_API_KEY;
    const url='/v1/street-view?lat=38.03&lon=-78.51&heading=90';
    assert.equal((await app.inject(url)).statusCode,503);assert.equal(calls,0);
    process.env.GOOGLE_STREET_VIEW_API_KEY='test-only-do-not-leak';
    assert.equal((await app.inject('/v1/street-view?lat=0&lon=0')).statusCode,400);
    assert.equal((await app.inject(url)).statusCode,404);assert.equal(calls,1);
    status='REQUEST_DENIED';
    const denied=await app.inject(url);assert.equal(denied.statusCode,502);assert.ok(!denied.body.includes('test-only'));
    status='OK';
    const image=await app.inject(url);assert.equal(image.statusCode,200);assert.equal(image.headers['cache-control'],'no-store');
    assert.equal(image.headers['content-type'],'image/jpeg');assert.deepEqual([...image.rawPayload],[1,2,3]);
  } finally { if(original===undefined)delete process.env.GOOGLE_STREET_VIEW_API_KEY;else process.env.GOOGLE_STREET_VIEW_API_KEY=original;await app.close(); }
});

test('rerouting requires sustained accurate deviation and throttles retries',async()=>{
  const {RerouteGate}=await import('../../../apps/mobile/src/lib/navigation.ts');
  const gate=new RerouteGate();
  const off={step:0,along:0,remaining:100,toNext:10,arrived:false,offRoute:true,poorGps:false};
  assert.equal(gate.shouldReroute(off,0),false);
  assert.equal(gate.shouldReroute(off,2000),false);
  assert.equal(gate.shouldReroute({...off,poorGps:true},5000),false);
  assert.equal(gate.shouldReroute(off,6000),false);
  assert.equal(gate.shouldReroute(off,9000),false);
  assert.equal(gate.shouldReroute(off,12000),true);
  assert.equal(gate.shouldReroute(off,16000),false);
  assert.equal(gate.shouldReroute(off,20000),false);
  assert.equal(gate.shouldReroute(off,25000),false);
  assert.equal(gate.shouldReroute(off,43000),true);
  assert.equal(gate.shouldReroute({...off,offRoute:false},45000),false);
});

test('traffic routes request live conditions and shortest separately, returning ranked choices',async()=>{
  const {trafficRoutes}=await import('../src/routing/traffic.js');
  const urls:URL[]=[];
  const request=(async(input:string|URL|Request)=>{
    const url=new URL(String(input));urls.push(url);
    const shortest=url.searchParams.get('routeType')==='shortest';
    const length=shortest?100:150,time=shortest?50:30;
    return new Response(JSON.stringify({routes:[{
      summary:{lengthInMeters:length,travelTimeInSeconds:time,trafficDelayInSeconds:10},
      legs:[{points:[{longitude:a[0],latitude:a[1]},{longitude:shortest ? -78.5098:-78.5097,latitude:38.0301},{longitude:b[0],latitude:b[1]}]}],
      guidance:{instructions:[{pointIndex:0,routeOffsetInMeters:0,travelTimeInSeconds:0,message:'Follow Test Street'}, {pointIndex:2,routeOffsetInMeters:length,travelTimeInSeconds:time,message:'Arrive'}]},
    }]}),{headers:{'content-type':'application/json'}});
  }) as typeof fetch;
  const routes=await trafficRoutes({type:'Point',coordinates:a as [number,number]},{type:'Point',coordinates:b as [number,number]},'test-key',request);
  assert.equal(urls.length,2);assert.ok(urls.every(u=>u.searchParams.get('traffic')==='true' && u.searchParams.get('departAt')==='now'));
  assert.equal(routes[0]!.durationSeconds,30);assert.equal(routes[1]!.distanceMeters,100);
  assert.equal(routes[0]!.traffic?.status,'live');assert.equal(routes[0]!.traffic?.delaySeconds,10);
  assert.equal(routes[0]!.steps[0]!.instruction,'Follow Test Street');
  await assert.rejects(()=>trafficRoutes({type:'Point',coordinates:a as [number,number]},{type:'Point',coordinates:b as [number,number]},'test-key',(async()=>new Response('',{status:503})) as typeof fetch),/unavailable/);
});

test('route API retains local choices and labels traffic unavailable on provider failure',async()=>{
  const {registerRoute}=await import('../src/routes/route.js');
  const app=Fastify();
  const original=process.env.TOMTOM_API_KEY;
  const local={id:'drive-fastest',label:'Fastest',mode:'drive',durationSeconds:100,distanceMeters:300,steps:[],geometry:{type:'LineString',coordinates:[a,b]}};
  app.decorate('store',{searchIndex:[]} as never);
  app.decorate('routingEngine',{route:()=>[local],stats:{nodes:2,edges:1}} as never);
  registerRoute(app,(async()=>new Response('',{status:503})) as typeof fetch);
  try {
    process.env.TOMTOM_API_KEY='test-only-key';
    const response=await app.inject({method:'POST',url:'/v1/route',payload:{origin:{type:'Point',coordinates:a},destination:{type:'Point',coordinates:b},mode:'drive',accessibility:{avoidStairs:true}}});
    assert.equal(response.statusCode,200);
    assert.equal(response.json().routes[0].traffic.status,'unavailable');
    assert.equal(response.json().routes[0].accessibilityRequest.avoidStairs,true);
    assert.ok(!response.body.includes('test-only-key'));
  } finally { if(original===undefined)delete process.env.TOMTOM_API_KEY;else process.env.TOMTOM_API_KEY=original;await app.close(); }
});

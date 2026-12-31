import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import type { DataStore } from '../src/data/store.js';
import { ClosureStore, type CampusClosure } from '../src/data/closures.js';
import { closureGuard } from '../src/routing/closures.js';
import { publicCache } from '../../../apps/mobile/src/services/cache.ts';
import { validateApiUrl } from '../../../apps/mobile/config/api-url.cjs';
const a=[-78.51,38.03],b=[-78.509,38.03],c=[-78.508,38.03];
const fc=(features:unknown[]=[])=>({type:'FeatureCollection' as const,features});
const line=(id:string,coordinates:number[][])=>({type:'Feature',id,geometry:{type:'LineString',coordinates},properties:{highway:'residential'}});
const store=():DataStore=>({processedDir:'',buildings:fc([{type:'Feature',properties:{id:'test',name:'Test'}}]),paths:fc([line('direct',[a,b,c]),line('detour',[a,[-78.51,38.031],[-78.508,38.031],c])]),bike:fc(),roads:fc(),entrances:fc(),parking:fc(),pois:fc(),busRoutes:[],busStops:fc(),busShapes:fc(),searchIndex:[],manifest:null});
const request={origin:{type:'Point',coordinates:a},destination:{type:'Point',coordinates:c},mode:'walk'};
const closure=(now:number):CampusClosure=>({id:'closed',name:'Path closed',description:null,severity:'closed',affectedModes:['walk','bike','drive'],startsAt:new Date(now-10000).toISOString(),endsAt:new Date(now+3600000).toISOString(),updatedAt:new Date(now).toISOString(),geometry:{type:'Polygon',coordinates:[[[-78.5095,38.0299],[-78.5085,38.0299],[-78.5085,38.0301],[-78.5095,38.0301],[-78.5095,38.0299]]]}});

test('public API rejects malformed or excessive input and offers no campus/admin writes',async()=>{
  const app=await buildApp(store());
  try {
    for(const url of ['/v1/search?q=x&limit=-1','/v1/search?q=x&limit=NaN','/v1/search?q[]=x','/v1/search?q='+ 'x'.repeat(121),'/v1/layers/buildings?limit=1001','/v1/layers/buildings?offset=-1','/v1/search?q=x&admin=true']) assert.equal((await app.inject(url)).statusCode,400,url);
    for(const payload of [{...request,mode:'fly'},{...request,role:'admin'},{...request,accessibility:{wheelchair:'yes'}},{...request,origin:{type:'Point',coordinates:[-78.5]}},{...request,origin:{type:'Point',coordinates:['-78.5',38.03]}},{...request,origin:{type:'Point',coordinates:[181,0]}},{...request,origin:{type:'Point',coordinates:[0,0]}}]) assert.equal((await app.inject({method:'POST',url:'/v1/route',payload})).statusCode,400);
    for(const method of ['POST','PUT','PATCH','DELETE'] as const) for(const url of ['/v1/buildings','/v1/layers/paths','/v1/closures','/admin','/reports']) assert.equal((await app.inject({method,url})).statusCode,404);
    const large=await app.inject({method:'POST',url:'/v1/route',payload:{...request,padding:'x'.repeat(9000)}});assert.equal(large.statusCode,413);
    assert.equal((await app.inject('/v1/search?q=%27%3BDELETE%20FROM%20buildings%3B--')).statusCode,200);
  } finally {await app.close();}
});

test('rate limiting ignores spoofed forwarding headers and errors do not leak internals',async()=>{
  const app=await buildApp(store(),undefined,{rateMax:2});
  app.get('/test-failure',()=>{throw new Error('password=secret SQL SELECT internal_table');});
  try {
    const error=await app.inject('/test-failure');assert.equal(error.statusCode,500);assert.ok(!error.body.includes('secret'));assert.ok(!error.body.includes('SQL'));assert.equal(error.headers['x-content-type-options'],'nosniff');
    assert.equal((await app.inject('/health')).statusCode,200);
    const limited=await app.inject({url:'/health',headers:{'x-forwarded-for':'1.2.3.4'}});assert.equal(limited.statusCode,429);assert.ok(limited.headers['retry-after']);
  } finally {await app.close();}
});

test('public layer pagination and ETags avoid repeated payload downloads',async()=>{
  const app=await buildApp(store());
  try {
    const result=await app.inject('/v1/layers/buildings?limit=1');assert.equal(result.json().features.length,1);assert.equal(result.json().total,1);
    assert.equal((await app.inject({url:'/v1/layers/buildings?limit=1',headers:{'if-none-match':String(result.headers.etag)}})).statusCode,304);
    assert.equal((await app.inject('/v1/layers/buildings?limit=1&offset=1')).json().features.length,0);
  } finally {await app.close();}
});

test('closures affect routing, expire by time, and stop new routes when the source is stale',async()=>{
  let now=Date.now(),fail=false;
  const restrictions=new ClosureStore(async()=>{if(fail)throw new Error('database down');return [closure(now)];},()=>now);
  await restrictions.refresh();
  const app=await buildApp(store(),restrictions);
  try {
    const response=await app.inject({method:'POST',url:'/v1/route',payload:request});assert.equal(response.statusCode,200,response.body);
    const blocked=closureGuard(restrictions.snapshot().closures);
    for(const route of response.json().routes) assert.ok(route.geometry.coordinates.every((p:number[],i:number,points:number[][])=>i===0||!blocked(points[i-1]!,p,'walk')));
    fail=true;now+=121000;await restrictions.refresh();
    assert.equal(restrictions.snapshot().stale,true);
    assert.equal((await app.inject({method:'POST',url:'/v1/route',payload:request})).statusCode,503);
    assert.equal((await app.inject('/v1/closures')).json().stale,true);
    assert.equal((await app.inject('/v1/layers/buildings')).statusCode,200);
    now+=3600000;assert.equal(restrictions.snapshot().closures.length,0);
    fail=false;await restrictions.refresh();assert.equal(restrictions.snapshot().stale,false);
  } finally {await app.close();}
});

test('polygon restrictions detect crossings, respect modes and preserve holes',()=>{
  const item=closure(Date.now());item.affectedModes=['walk'];
  const blocked=closureGuard([item]);assert.equal(blocked(a,c,'walk'),true);assert.equal(blocked(a,c,'drive'),false);assert.equal(blocked([-78.51,38.031],[-78.508,38.031],'walk'),false);
  item.geometry={type:'Polygon',coordinates:[[[0,0],[10,0],[10,10],[0,10],[0,0]],[[2,2],[8,2],[8,8],[2,8],[2,2]]]};
  const hole=closureGuard([item]);assert.equal(hole([3,3],[7,7],'walk'),false);assert.equal(hole([1,1],[3,3],'walk'),true);assert.equal(hole([-1,5],[11,5],'walk'),true);
});

test('public cache tolerates corruption and storage failure and isolates API environments',async()=>{
  const map=new Map<string,string>();const storage={getItem:async(k:string)=>map.get(k)??null,setItem:async(k:string,v:string)=>{map.set(k,v);}};
  const cache=publicCache(storage,'production');const valid=(v:unknown):v is {name:string}=>!!v&&typeof v==='object'&&'name' in v&&typeof v.name==='string';
  const value={data:{name:'Rice Hall'},checkedAt:new Date().toISOString(),etag:'version1'};
  await cache.write('buildings',value);assert.deepEqual(await cache.read('buildings',valid),value);
  assert.equal(await publicCache(storage,'development').read('buildings',valid),null);
  map.set('campus:v1:production:buildings','{broken');assert.equal(await cache.read('buildings',valid),null);
  await cache.write('buildings',{...value,checkedAt:'not a date'});assert.equal(await cache.read('buildings',valid),null);
  const unavailable=publicCache({getItem:async()=>{throw new Error();},setItem:async()=>{throw new Error();}},'broken');assert.equal(await unavailable.read('buildings',valid),null);await unavailable.write('buildings',value);
});

test('release API configuration rejects HTTP, local hosts, credentials and malformed URLs',()=>{
  for(const url of ['http://example.com','https://localhost','https://192.168.1.1','https://127.0.0.1','https://10.1.1.1','https://user:secret@example.com','file:///tmp/api','https://example.com?secret=1'])assert.throws(()=>validateApiUrl(url,true));
  assert.equal(validateApiUrl('https://api.example.com/',true),'https://api.example.com');assert.equal(validateApiUrl('http://192.168.1.1:4000',false),'http://192.168.1.1:4000');
});

function productionEnv(t: import('node:test').TestContext) {
  for (const key of ['NODE_ENV','RENDER','RENDER_SERVICE_TYPE','RENDER_EDGE_TLS','TRUSTED_PROXY_CIDRS']) {
    const previous = process.env[key];
    delete process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  process.env.NODE_ENV = 'production';
}

const renderFlags = { RENDER: 'true', RENDER_SERVICE_TYPE: 'web', RENDER_EDGE_TLS: 'true' };
const spoofed = { 'x-forwarded-proto': 'https', 'x-forwarded-for': '192.0.2.1', forwarded: 'proto=https' };

test('Render edge TLS accepts probes and API calls without trusting forwarded headers',async t=>{
  productionEnv(t);
  Object.assign(process.env, renderFlags, { TRUSTED_PROXY_CIDRS: '127.0.0.1/32' });
  const app=await buildApp(store(),undefined,{rateMax:1});
  t.after(()=>app.close());
  app.get('/peer',req=>({ip:req.ip,protocol:req.protocol}));
  const peer=await app.inject({url:'/peer',remoteAddress:'127.0.0.1',headers:spoofed});
  assert.deepEqual(peer.json(),{ip:'127.0.0.1',protocol:'http'});
  assert.equal(peer.headers['strict-transport-security'],'max-age=31536000');
  assert.equal((await app.inject('/v1/buildings')).statusCode,429);
  const probe=await app.inject('/health');
  assert.equal(probe.statusCode,200);
  assert.equal(probe.json().ok,true);
  assert.equal((await app.inject({url:'/health',headers:spoofed})).statusCode,429);
});

test('incomplete or incorrect Render flags keep production HTTPS enforcement',async t=>{
  productionEnv(t);
  for (const [key,invalid] of Object.entries({RENDER:'false',RENDER_SERVICE_TYPE:'worker',RENDER_EDGE_TLS:'TRUE'})) {
    for (const value of [undefined,invalid]) {
      Object.assign(process.env,renderFlags);
      if(value===undefined) delete process.env[key];
      else process.env[key]=value;
      const app=await buildApp(store());
      try {
        assert.equal((await app.inject('/health')).statusCode,426,key);
        assert.equal((await app.inject({url:'/v1/buildings',headers:spoofed})).statusCode,426,key);
      } finally {await app.close();}
    }
  }
});

test('production rejects spoofed HTTPS and accepts only a configured trusted proxy',async t=>{
  productionEnv(t);
  let app=await buildApp(store());
  try {
    assert.equal((await app.inject('/health')).statusCode,426);
    assert.equal((await app.inject({url:'/health',headers:spoofed})).statusCode,426);
    await app.close();process.env.TRUSTED_PROXY_CIDRS='127.0.0.1/32';app=await buildApp(store());
    assert.equal((await app.inject({url:'/health',remoteAddress:'127.0.0.1',headers:{'x-forwarded-proto':'https'}})).statusCode,200);
    assert.equal((await app.inject({url:'/health',remoteAddress:'192.0.2.1',headers:{'x-forwarded-proto':'https'}})).statusCode,426);
  } finally {
    await app.close();
  }
});

test('closure avoidance covers bike riding and driving including fallback road paths',async()=>{
  const data=store();data.bike=data.paths;data.roads=data.paths;
  const restrictions=new ClosureStore(async()=>[closure(Date.now())]);await restrictions.refresh();
  const app=await buildApp(data,restrictions);const blocked=closureGuard(restrictions.snapshot().closures);
  try {
    for(const mode of ['bike','drive'] as const) {
      const response=await app.inject({method:'POST',url:'/v1/route',payload:{...request,mode}});
      assert.equal(response.statusCode,200,response.body);
      for(const route of response.json().routes)assert.ok(route.geometry.coordinates.every((p:number[],i:number,points:number[][])=>i===0||!blocked(points[i-1]!,p,mode)));
    }
  } finally {await app.close();}
});

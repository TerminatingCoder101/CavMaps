// Run after building routing-core and api: node --expose-gc services/api/benchmarks/routing.mjs
// Uses only the local snapshot. No network, DB, or external providers.
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { loadDataStore } from '../dist/data/store.js';
import { createRoutingEngine } from '../dist/routing/engine.js';
import { closureGuard } from '../dist/routing/closures.js';

const count = Number(process.argv[2] ?? 20);
const pairs = [
  ['The Rotunda', 'Newcomb Hall'],
  ['Newcomb Hall', 'Clemons Library'],
  ['Rice Hall', 'Old Cabell Hall'],
  ['John Paul Jones Arena', 'Aquatic and Fitness Center'],
];
const modes = ['walk','bike','drive'];
const requests = pairs.flatMap(([from,to]) => modes.map(mode => ({
  from, to, mode, times: [], hashes: new Set(),
})));
const rss = () => Math.round(process.memoryUsage().rss / 1048576);
const percentile = (times,p) => +[...times].sort((a,b)=>a-b)[Math.ceil(p*times.length)-1].toFixed(2);
let store = loadDataStore();
let engine = createRoutingEngine(store);
global.gc?.();
console.log('Initial RSS MiB',rss());
const rebuild = [];
for (let i=0;i<3;i++) {
  const next = loadDataStore();
  const start = performance.now();
  const replacement = createRoutingEngine(next);
  rebuild.push(Math.round(performance.now()-start));
  console.log('Rebuild RSS MiB',rss());
  store=next;
  engine=replacement;
  global.gc?.();
}
console.log('Rebuild ms',rebuild);
function ref(name) {
  const hit=store.searchIndex.find(x=>x.kind==='building' && x.title===name);
  if (!hit) throw Error(name);
  return {locationId:hit.id};
}
for (let i=0;i<=count;i++) {
  for (const item of requests) {
    const body={origin:ref(item.from),destination:ref(item.to),mode:item.mode,alternatives:true};
    const start=performance.now();
    const routes=engine.route(body,closureGuard([]));
    const elapsed=performance.now()-start;
    if (!Array.isArray(routes) || !routes.length) throw Error(JSON.stringify({body,routes}));
    if (i) item.times.push(elapsed);
    item.hashes.add(createHash('sha256').update(JSON.stringify(routes)).digest('hex'));
    if (!i) console.log(item.from,item.to,item.mode,Math.round(routes[0].distanceMeters),routes.length,elapsed.toFixed(1));
  }
}
for (const {from,to,mode,times,hashes} of requests) {
  console.log(JSON.stringify({from,to,mode,n:count,median:percentile(times,.5),p95:percentile(times,.95),hashes:[...hashes]}));
}
global.gc?.();
console.log('Final RSS MiB',rss(),'peak MiB',Math.round(process.resourceUsage().maxRSS/1024));
const { refreshRoutingEngine } = await import('../dist/routing/engine.js');
if (refreshRoutingEngine) {
  const times = [];
  for (let i=0;i<3;i++) {
    const next = loadDataStore();
    const start = performance.now();
    if (await refreshRoutingEngine(engine,store,next) !== engine) throw Error('Unchanged graph rebuilt');
    times.push(Math.round(performance.now()-start));
  }
  console.log('Unchanged refresh ms',times);
}

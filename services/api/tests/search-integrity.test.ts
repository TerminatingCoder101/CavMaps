import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { applyTransitSnapshot, loadDataStore } from '../src/data/store.js';
import type { SearchResult } from '@cavmaps/types';
import { landmarkFeatures } from '../../data-ingestion/src/osm.js';

test('OSM landmark selection includes nodes, ways and multipolygons without guessing missing positions', () => {
  const tags = {name:'Scott Stadium',leisure:'stadium'};
  assert.deepEqual(landmarkFeatures([{type:'way',id:242316963,nodes:[],tags}],[]),[]);
  const store=loadDataStore();
  for (const title of ['Scott Stadium','The Lawn','Beta Bridge','Shannon Library','Memorial to Enslaved Laborers']) {
    assert.equal(store.searchIndex.filter(s=>s.title===title && s.kind==='landmark').length,1,title);
  }
});

test('search ranks the stadium, retains its stops and excludes only legacy room placeholders',async()=>{
  const store=loadDataStore();
  const marker='Room (placeholder until UVA indoor data)';
  assert.ok(!store.searchIndex.some(s=>s.subtitle===marker));
  const rice=store.searchIndex.find(s=>s.title==='Rice Hall')!;
  store.searchIndex.push({...rice,id:'old',kind:'room',title:'Rice Hall — Room 340',subtitle:marker},
    {...rice,id:'future',kind:'room',title:'Fixture room',subtitle:'Test fixture'});
  applyTransitSnapshot(store);
  assert.ok(store.searchIndex.some(s=>s.id==='future'));
  assert.ok(!store.searchIndex.some(s=>s.id==='old'));
  const app=await buildApp(store);
  const search=async(q:string):Promise<SearchResult[]> =>
    (await app.inject({url:'/v1/search',query:{q}})).json().results;
  try {
    const hits=await search('Scott Stadium');
    assert.equal(hits[0]?.id,'landmark-way-242316963');
    assert.deepEqual(hits[0]?.position.coordinates,[-78.5134862,38.0309206]);
    assert.ok(hits.some(s=>s.kind==='bus_stop' && s.title.includes('Scott Stadium')));
    for(const name of ['Rice Hall','New Cabell Hall','Clark Hall','Olsson Hall'])
      assert.equal((await search(name))[0]?.kind,'building');
    assert.ok(!(await search('Rice 340')).some(s=>s.id==='old'));
  } finally { await app.close(); }
});

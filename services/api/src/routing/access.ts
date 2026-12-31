import { closestPath, type GraphEdge, type GraphNode, type LineFeature, type NodeSpatialIndex,
  type PathConstraints, type PathResult, type RoutingGraph } from '@cavmaps/routing-core';
import type { GeoPoint, RouteRequest } from '@cavmaps/types';
import type { DataStore } from '../data/store.js';
import { inside, onSegment, crosses } from './closures.js';

type Building = {
  properties: {id:string; wheelchair?:string; centroid?:GeoPoint};
  geometry: {type:'Polygon';coordinates:number[][][]} | {type:'MultiPolygon';coordinates:number[][][][]};
};
type Entrance = {geometry:GeoPoint;properties:{buildingId?:string;accessible?:boolean;source?:string;entrance?:string}};
type Candidate = {node:GraphNode; verified:boolean; building:boolean; distance:number};
type Pair = {start:Candidate; goal:Candidate; path:PathResult; verified:number};
const key = ([x,y]:number[]) => `n:${x!.toFixed(5)},${y!.toFixed(5)}`;
const vertex = ([x,y]:number[]) => `${x!.toFixed(9)},${y!.toFixed(9)}`;
const outdoor = new Set(['path','pedestrian','footway','crossing']);

// Index exterior walls at the same precision as the walk graph. Following
// a mapped perimeter is allowed, cutting across the interior is not.
function wallGuard(buildings:Building[]) {
  const grid = new Map<string,number[][][]>();
  const cell = (v:number) => Math.floor(v*1000);
  for (const {geometry} of buildings) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const [outer] of polygons) {
      if (!outer?.length) continue;
      const ring = outer.map(p=>p.map(v=>Number(v.toFixed(5))));
      const xs = ring.map(p=>cell(p[0]!)), ys = ring.map(p=>cell(p[1]!));
      const maxX=Math.max(...xs), maxY=Math.max(...ys);
      for(let x=Math.min(...xs);x<=maxX;x++) for(let y=Math.min(...ys);y<=maxY;y++){
        const id=x+','+y;
        if(!grid.has(id)) grid.set(id,[]);
        grid.get(id)!.push(ring);
      }
    }
  }
  return (a:number[],b:number[])=>{
    const mid=[(a[0]!+b[0]!)/2,(a[1]!+b[1]!)/2];
    const x1=cell(a[0]!),x2=cell(b[0]!),y1=cell(a[1]!),y2=cell(b[1]!);
    for(let x=Math.min(x1,x2);x<=Math.max(x1,x2);x++) for(let y=Math.min(y1,y2);y<=Math.max(y1,y2);y++){
      const rings=grid.get(x+','+y);
      if(!rings) continue;
      for(const ring of rings){
        if(ring.some((p,i)=>i>0 && crosses(a,b,ring[i-1]!,p))) return true;
        if(inside(mid,ring) && !ring.some((p,i)=>i>0 && onSegment(ring[i-1]!,p,mid))) return true;
      }
    }
    return false;
  };
}

export function createAccessRouter(store:DataStore,graph:RoutingGraph,index:NodeSpatialIndex) {
  const buildings=(store.buildings.features as Building[]).filter(b=>b.geometry?.coordinates);
  const entrances=store.entrances.features as Entrance[];
  const walls=wallGuard(buildings);
  // Only map geometry is memoized. Live closure checks always run separately.
  const safeEdges=new WeakMap<GraphEdge,boolean>();
  function outdoorEdge(edge:GraphEdge) {
    const saved=safeEdges.get(edge);
    if(saved!==undefined) return saved;
    const a=graph.nodes.get(edge.from)!, b=graph.nodes.get(edge.to)!;
    const allowed=outdoor.has(edge.attributes?.roadType??'') && !walls([a.lon,a.lat],[b.lon,b.lat]);
    safeEdges.set(edge,allowed);
    return allowed;
  }
  // Require a shared source vertex, not just a rounded node near a wall.
  const boundary=new Set<string>();
  for(const {geometry} of buildings){
    const polygons=geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates;
    for(const [outer] of polygons) for(const p of outer??[]) boundary.add(vertex(p));
  }
  const shared=new Set<string>();
  for(const way of store.paths.features as LineFeature[]){
    if(!outdoor.has(way.properties?.highway??'path')) continue;
    for(const p of way.geometry.coordinates) if(boundary.has(vertex(p))) shared.add(vertex(p));
  }

  function candidates(ref:RouteRequest['origin'], point:GeoPoint, blocked:PathConstraints['isBlocked']) {
    const building=buildings.find(b=>'locationId' in ref ? b.properties.id===ref.locationId :
      b.properties.centroid && vertex(b.properties.centroid.coordinates)===vertex(point.coordinates));
    if(building?.properties.wheelchair==='no') return [];
    const vertices=new Set<string>(), verified=new Set<string>(), denied=new Set<string>();
    if(building){
      const {geometry}=building;
      const polygons=geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates;
      for(const [outer] of polygons) for(const p of outer??[]) if(shared.has(vertex(p))) vertices.add(key(p));
      for(const {geometry,properties:p} of entrances){
        if(p.buildingId!==building.properties.id) continue;
        const id=key(geometry.coordinates);
        if(p.accessible===false || ['exit','emergency','private'].includes(p.entrance??'')) denied.add(id);
        // Legacy OSM imports incorrectly marked all main doors accessible.
        else if(p.accessible===true && (p.source==='uva'||p.source==='manual'||(p.source==='osm' && p.entrance!=='main')) && shared.has(vertex(geometry.coordinates))) verified.add(id);
      }
    } else {
      // Never move an arbitrary GPS fix across an unmapped gap.
      vertices.add(key(point.coordinates));
    }
    const choices:Candidate[]=[];
    for(const {node,distance} of index.within(...point.coordinates,building?100:1)){
      if(!vertices.has(node.id)||denied.has(node.id)) continue;
      const reachable=graph.outgoing.get(node.id)?.some(edge=>{
        if(!edge.accessible||edge.hasStairs||edge.attributes?.constructionClosed||!outdoorEdge(edge))return false;
        const other=graph.nodes.get(edge.to)!;
        return !blocked?.([node.lon,node.lat],[other.lon,other.lat],'walk');
      });
      if(reachable) choices.push({node,distance,verified:verified.has(node.id),building:!!building});
    }
    return choices.sort((a,b)=>Number(b.verified)-Number(a.verified)||a.distance-b.distance).slice(0,6);
  }

  return (req:RouteRequest,origin:GeoPoint,destination:GeoPoint,base:PathConstraints)=>{
    const constraints={...base,avoidStairs:true,wheelchair:true,edgeFilter:outdoorEdge};
    const starts=candidates(req.origin,origin,base.isBlocked), goals=candidates(req.destination,destination,base.isBlocked);
    if(!starts.length||!goals.length) return;
    let best:Pair|undefined;
    // Search the most strongly supported pairs first. At most four traversals.
    for(const [from,to] of [[true,true],[true,false],[false,true],[false,false]] as const){
      const verified=Number(from)+Number(to);
      if(best && best.verified>verified) break;
      const sources=starts.filter(c=>c.verified===from), targets=goals.filter(c=>c.verified===to);
      if(!sources.length||!targets.length) continue;
      const path=closestPath(graph,sources.map(c=>c.node.id),targets.map(c=>c.node.id),constraints);
      if(!path?.edgeIds.length || (best && best.path.durationSeconds<=path.durationSeconds)) continue;
      const start=sources.find(c=>c.node.id===path.nodeIds[0])!;
      const goal=targets.find(c=>c.node.id===path.nodeIds.at(-1))!;
      best={start,goal,path,verified};
    }
    if(!best) return;
    const describe=(c:Candidate)=>c.verified?'a verified accessible entrance':c.building?'the outdoor path (entrance unverified)':'the mapped path';
    const notice=`Stair-free outdoor route. Start at ${describe(best.start)}. End at ${describe(best.goal)}. Slopes and curb access may be unknown.`;
    return {start:best.start.node,goal:best.goal.node,path:best.path,constraints,notice};
  };
}

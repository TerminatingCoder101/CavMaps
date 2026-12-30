import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_URL, apiRequest } from '../lib/api';
import { publicCache, type Cached } from './cache';
import type { TravelMode } from '../lib/types';
export interface BuildingFeature {
  type:'Feature'; geometry:{type:'Polygon';coordinates:number[][][]}|{type:'MultiPolygon';coordinates:number[][][][]};
  properties:{id:string;name:string;abbreviation?:string;centroid?:{coordinates:[number,number]}};
}
export interface BuildingCollection {type:'FeatureCollection';features:BuildingFeature[];}
export interface ClosureSnapshot {
  closures:{id:string;name:string;geometry:{type:'Polygon';coordinates:number[][][]}|{type:'MultiPolygon';coordinates:number[][][][]};affectedModes:TravelMode[];severity:string;startsAt:string;endsAt:string}[];
  stale:boolean;configured:boolean;checkedAt:string|null;
}
export const cache=publicCache(AsyncStorage,API_URL);
export function isBuildings(data:unknown):data is BuildingCollection {
  if(!data||typeof data!=='object')return false;
  const collection=data as BuildingCollection;
  return collection.type==='FeatureCollection' && Array.isArray(collection.features) && collection.features.length<=1000 && collection.features.every(f=>typeof f?.properties?.id==='string' && typeof f.properties.name==='string' && ['Polygon','MultiPolygon'].includes(f.geometry?.type) && validCoordinates(f.geometry.coordinates));
}
function validCoordinates(value:unknown):boolean {
  if(!Array.isArray(value)||!value.length)return false;
  if(typeof value[0]==='number')return value.length===2 && value.every(Number.isFinite) && Math.abs(value[0])<=180 && Math.abs(value[1])<=90;
  return value.every(validCoordinates);
}
export async function refreshBuildings(previous:Cached<BuildingCollection>|null):Promise<Cached<BuildingCollection>> {
  const response=await apiRequest('/v1/layers/buildings?limit=1000',{headers:previous?.etag?{'If-None-Match':previous.etag}:{}});
  if(response.status===304 && previous) {
    const updated={...previous,checkedAt:new Date().toISOString()};await cache.write('buildings',updated);return updated;
  }
  if(!response.ok)throw new Error('Campus information is unavailable.');
  const data:unknown=await response.json();
  if(!isBuildings(data))throw new Error('Campus information is unavailable.');
  const value={data,checkedAt:new Date().toISOString(),etag:response.headers.get('etag')??undefined};
  await cache.write('buildings',value);return value;
}
export async function refreshClosures():Promise<ClosureSnapshot> {
  const response=await apiRequest('/v1/closures');
  if(!response.ok)throw new Error('Closure information is unavailable.');
  const value=await response.json() as ClosureSnapshot;
  if(!Array.isArray(value.closures)||value.closures.length>500||typeof value.stale!=='boolean'||typeof value.configured!=='boolean'||!(value.checkedAt===null||typeof value.checkedAt==='string')||!value.closures.every(c=>typeof c.id==='string'&&typeof c.name==='string'&&['Polygon','MultiPolygon'].includes(c.geometry?.type)&&validCoordinates(c.geometry.coordinates)))throw new Error('Closure information is unavailable.');
  return value;
}

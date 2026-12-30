import type { GeoPoint, RouteOption, RouteStep } from "@cavmaps/types";
import { haversineMeters } from "@cavmaps/routing-core";
import { rankRoutes } from "./alternatives.js";
interface ProviderRoute {
  summary: { lengthInMeters:number; travelTimeInSeconds:number; trafficDelayInSeconds?:number };
  legs: { points: {latitude:number;longitude:number}[] }[];
  guidance?: { instructions: { pointIndex:number; routeOffsetInMeters:number; travelTimeInSeconds:number; message?:string; street?:string; maneuver?:string }[] };
}
function convert(route:ProviderRoute,origin:GeoPoint,destination:GeoPoint):RouteOption {
  const coords=route.legs.flatMap(l=>l.points.map(p=>[p.longitude,p.latitude]));
  if(coords.length<2 || !coords.every(p=>p.every(Number.isFinite)) || !Number.isFinite(route.summary.travelTimeInSeconds) || !Number.isFinite(route.summary.lengthInMeters))throw new Error("Invalid traffic route");
  const instructions=route.guidance?.instructions;
  if(!instructions?.length || instructions[0]!.pointIndex!==0)throw new Error("Traffic guidance unavailable");
  const steps:RouteStep[]=instructions.map((instruction,index)=>{
    const next=instructions[index+1];
    const end=next?.pointIndex ?? coords.length-1;
    if(!Number.isInteger(instruction.pointIndex) || instruction.pointIndex<0 || end<instruction.pointIndex || end>=coords.length)throw new Error("Invalid traffic guidance");
    return {
      instruction:instruction.message ?? (instruction.street ? `Follow ${instruction.street}` : "Continue on the road"),
      mode:"drive", maneuver:instruction.maneuver,
      distanceMeters:Math.max(0,(next?.routeOffsetInMeters ?? route.summary.lengthInMeters)-instruction.routeOffsetInMeters),
      durationSeconds:Math.max(0,(next?.travelTimeInSeconds ?? route.summary.travelTimeInSeconds)-instruction.travelTimeInSeconds),
      geometry:{type:"LineString",coordinates:coords.slice(instruction.pointIndex,end+1)},
    };
  });
  const access=(a:number[],b:number[],instruction:string):RouteStep[]=>{
    const distance=haversineMeters(a[0]!,a[1]!,b[0]!,b[1]!);
    if(distance>400)throw new Error("Traffic route too far from building access");
    return distance<1?[]:[{instruction,mode:"walk",distanceMeters:distance,durationSeconds:distance/1.2,geometry:{type:"LineString",coordinates:[a,b]}}];
  };
  const before=access(origin.coordinates,coords[0]!,"Walk to the road (approximate building access)");
  const after=access(coords.at(-1)!,destination.coordinates,"Walk from the road to the destination (approximate building access)");
  const extra=[...before,...after];
  const all=[...before,...steps,...after,{instruction:"Arrive at your destination",mode:"walk" as const,maneuver:"arrive",distanceMeters:0,durationSeconds:0,geometry:{type:"LineString" as const,coordinates:[destination.coordinates]}}];
  return {id:"traffic",label:"Traffic-aware driving",mode:"drive",steps:all,
    geometry:{type:"LineString",coordinates:[origin.coordinates,...coords,destination.coordinates]},
    distanceMeters:route.summary.lengthInMeters+extra.reduce((sum,s)=>sum+s.distanceMeters,0),
    durationSeconds:route.summary.travelTimeInSeconds+extra.reduce((sum,s)=>sum+s.durationSeconds,0),
    traffic:{status:"live",provider:"TomTom",checkedAt:new Date().toISOString(),delaySeconds:route.summary.trafficDelayInSeconds ?? 0}};
}
export async function trafficRoutes(origin:GeoPoint,destination:GeoPoint,key:string,request:typeof fetch=fetch):Promise<RouteOption[]> {
  const locations=[origin,destination].map(p=>`${p.coordinates[1]},${p.coordinates[0]}`).join(":");
  const results=await Promise.all(["fastest","shortest"].map(async routeType=>{
    const params=new URLSearchParams({key,routeType,traffic:"true",departAt:"now",travelMode:"car",instructionsType:"text",language:"en-US",maxAlternatives:routeType==="fastest"?"2":"0"});
    const response=await request(`https://api.tomtom.com/routing/1/calculateRoute/${locations}/json?${params}`,{signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw new Error("Traffic provider unavailable");
    const data=await response.json() as {routes?:ProviderRoute[]};
    if(!data.routes?.length)throw new Error("Traffic routes unavailable");
    return data.routes.map(r=>convert(r,origin,destination));
  }));
  return rankRoutes(results.flat());
}

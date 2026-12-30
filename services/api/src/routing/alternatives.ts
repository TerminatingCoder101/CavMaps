import type { RouteOption } from "@cavmaps/types";

export function penalizeRoute(route: RouteOption): Set<string> {
  const points=route.geometry.coordinates;
  const key=(p:number[])=>`n:${p[0]!.toFixed(5)},${p[1]!.toFixed(5)}`;
  return new Set(points.slice(1).map((p,i)=>`${key(points[i]!)}>${key(p)}`));
}
/** Always reserve first and second positions for the two requested objectives. */
export function rankRoutes(routes: RouteOption[]): RouteOption[] {
  if(!routes.length)return [];
  const signature=(r:RouteOption)=>JSON.stringify(r.geometry.coordinates);
  const unique=[...new Map(routes.map(r=>[signature(r),r])).values()];
  const fastest=[...unique].sort((a,b)=>a.durationSeconds-b.durationSeconds || a.distanceMeters-b.distanceMeters)[0]!;
  const shortest=[...unique].sort((a,b)=>a.distanceMeters-b.distanceMeters || a.durationSeconds-b.durationSeconds)[0]!;
  const others=unique.filter(r=>r!==fastest && r!==shortest).sort((a,b)=>a.durationSeconds-b.durationSeconds);
  return [
    {...fastest,id:`${fastest.mode}-fastest`,label:"Fastest"},
    {...shortest,id:`${shortest.mode}-shortest`,label:shortest===fastest ? "Shortest distance · same as fastest" : "Shortest distance"},
    ...others.map((r,i)=>({...r,id:`${r.mode}-alternative-${i+1}`,label:`Alternative ${i+1}`})),
  ];
}

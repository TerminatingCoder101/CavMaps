import type { CampusClosure } from '../data/closures.js';
import type { TravelMode } from '@cavmaps/types';
type Point=number[];
const cross=(a:Point,b:Point,c:Point)=>(b[0]!-a[0]!)*(c[1]!-a[1]!)-(b[1]!-a[1]!)*(c[0]!-a[0]!);
export function onSegment(a:Point,b:Point,p:Point) {
  return Math.abs(cross(a,b,p))<1e-12 && p[0]!>=Math.min(a[0]!,b[0]!)-1e-10 && p[0]!<=Math.max(a[0]!,b[0]!)+1e-10 && p[1]!>=Math.min(a[1]!,b[1]!)-1e-10 && p[1]!<=Math.max(a[1]!,b[1]!)+1e-10;
}
export function crosses(a:Point,b:Point,c:Point,d:Point) {
  return cross(a,b,c)*cross(a,b,d)<0 && cross(c,d,a)*cross(c,d,b)<0;
}
function intersects(a:Point,b:Point,c:Point,d:Point) {
  return crosses(a,b,c,d) || onSegment(a,b,c) || onSegment(a,b,d) || onSegment(c,d,a) || onSegment(c,d,b);
}
export function inside(point:Point,ring:Point[]) {
  let found=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const a=ring[i]!,b=ring[j]!;
    if(onSegment(a,b,point))return true;
    if((a[1]!>point[1]!)!==(b[1]!>point[1]!) && point[0]!<(b[0]!-a[0]!)*(point[1]!-a[1]!)/(b[1]!-a[1]!)+a[0]!)found=!found;
  }
  return found;
}
export function closureGuard(closures:CampusClosure[]) {
  const areas=closures.filter(c=>c.severity==='closed').flatMap(c=>(c.geometry.type==='Polygon'?[c.geometry.coordinates]:c.geometry.coordinates).map(rings=>{
    const outer=rings[0]!;
    return {rings,modes:c.affectedModes,minX:Math.min(...outer.map(p=>p[0]!)),maxX:Math.max(...outer.map(p=>p[0]!)),minY:Math.min(...outer.map(p=>p[1]!)),maxY:Math.max(...outer.map(p=>p[1]!))};
  }));
  if (!areas.length) return () => false;
  const cache=new Map<string,boolean>();
  return (a:Point,b:Point,mode:TravelMode):boolean=>{
    const key=`${mode}:${a[0]},${a[1]}>${b[0]},${b[1]}`;
    const prior=cache.get(key);if(prior!==undefined)return prior;
    const blocked=areas.some(area=>{
      if(!area.modes.includes(mode) || Math.max(a[0]!,b[0]!)<area.minX || Math.min(a[0]!,b[0]!)>area.maxX || Math.max(a[1]!,b[1]!)<area.minY || Math.min(a[1]!,b[1]!)>area.maxY)return false;
      const inArea=(p:Point)=>inside(p,area.rings[0]!) && !area.rings.slice(1).some(hole=>inside(p,hole));
      if(inArea(a)||inArea(b))return true;
      return area.rings.some(ring=>ring.some((p,i)=>i>0&&intersects(a,b,ring[i-1]!,p)));
    });
    cache.set(key,blocked);return blocked;
  };
}

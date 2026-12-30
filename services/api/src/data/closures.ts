import type { TravelMode } from '@cavmaps/types';
export interface CampusClosure {
  id:string; name:string; description:string|null;
  geometry:{type:'Polygon';coordinates:number[][][]} | {type:'MultiPolygon';coordinates:number[][][][]};
  affectedModes:TravelMode[]; severity:'low'|'medium'|'high'|'closed';
  startsAt:string; endsAt:string; updatedAt:string;
}
export class ClosureStore {
  private records:CampusClosure[]=[];
  private checkedAt:number|null=null;
  private pending:Promise<void>|undefined;
  private timer:ReturnType<typeof setInterval>|undefined;
  constructor(private readonly loader?:()=>Promise<CampusClosure[]>,private readonly clock=Date.now) {}
  refresh():Promise<void> {
    if(!this.loader)return Promise.resolve();
    if(this.pending)return this.pending;
    this.pending=this.loader().then(rows=>{this.records=rows;this.checkedAt=this.clock();}).catch(()=>{
      // Keep last known restrictions, but never extend their freshness on failure.
    }).finally(()=>{this.pending=undefined;});
    return this.pending;
  }
  snapshot() {
    const now=this.clock();
    return {closures:this.records.filter(c=>Date.parse(c.startsAt)<=now && Date.parse(c.endsAt)>now),
      checkedAt:this.checkedAt===null?null:new Date(this.checkedAt).toISOString(),
      stale:this.checkedAt===null || now-this.checkedAt>120000,
      configured:!!this.loader};
  }
  start(){if(this.loader && !this.timer){this.timer=setInterval(()=>void this.refresh(),30000);this.timer.unref();}}
  stop(){if(this.timer)clearInterval(this.timer);this.timer=undefined;}
}

import { transitMessages } from '@cavmaps/types';
import { scheduleGap, usableSchedule } from '../transit/timetable.js';
import type { FastifyInstance } from 'fastify';
import { resolvePoint } from '../routing/engine.js';
import { trafficRoutes } from '../routing/traffic.js';
import type { RouteRequest, RouteOption } from '@cavmaps/types';
import { limits, routeBody } from '../security/schemas.js';
import { closureGuard } from '../routing/closures.js';
import { planTransit } from '../transit/planner.js';

export function registerRoute(app:FastifyInstance,request:typeof fetch=fetch):void {
  let trafficWindow=0,trafficRequests=0;
  let routeWindow=0,routeRequests=0;
  app.post<{Body:RouteRequest}>('/v1/route',{schema:{body:routeBody},config:{rateLimit:limits.route}},async(req,reply)=>{
    if(Date.now()-routeWindow>60000){routeWindow=Date.now();routeRequests=0;}
    if(++routeRequests>60)return reply.header("Retry-After","60").code(429).send({error:"Routing is busy. Please try again shortly."});
    const body=req.body;
    const transitError = (code: keyof typeof transitMessages, status = 404) =>
      reply.code(status).send({code, error: transitMessages[code]});
    const restrictions=app.closures?.snapshot() ?? {closures:[],configured:false,stale:true,checkedAt:null};
    if(restrictions.configured && restrictions.stale)return body.mode === 'transit'
      ? transitError('UTS_CLOSURES_UNAVAILABLE', 503) : reply.code(503).send({error:'Current closure information is unavailable. Please try again shortly.'});
    const blocked=closureGuard(restrictions.closures);
    const allowed=(route:RouteOption)=>route.steps.every(step=>step.geometry.coordinates.every((p,i,points)=>i===0 || !blocked(points[i-1]!,p,step.mode==='indoor'?'walk':step.mode))) && route.geometry.coordinates.every((p,i,points)=>i===0 || !blocked(points[i-1]!,p,body.mode));
    const origin=resolvePoint(app.store,body.origin),destination=resolvePoint(app.store,body.destination);
    if(!origin||!destination)return reply.code(400).send({error:'Choose a valid starting point and destination.'});
    // This is a campus service; arbitrary worldwide driving proxy requests are denied.
    if(![origin,destination].every(p=>p.coordinates[0]>=-78.56 && p.coordinates[0]<=-78.45 && p.coordinates[1]>=38.0 && p.coordinates[1]<=38.08))return reply.code(400).send({error:'Choose locations within the UVA campus area.'});
    let result;
    if(body.mode==='transit') {
      const feed=app.store.transit;
      const now = Date.now();
      if (!feed || !usableSchedule(feed, now)) return transitError('UTS_SCHEDULE_UNAVAILABLE', 503);
      const gap = scheduleGap(feed, now);
      if (gap) return transitError(gap);
      const live = await app.uts.live(feed);
      const offline = live.status === 'unavailable' && !live.routesCheckedAt;
      const inactive = new Set(live.routes.filter(r => !r.running).map(r => r.routeId));
      const plan = (guard?: typeof blocked) =>
        planTransit(feed, app.routingEngine, origin, destination, body.accessibility, guard, now, inactive);
      result = plan(blocked);
      if (!result.some(allowed)) {
        const closed = restrictions.closures.some(c => c.severity === 'closed' &&
          (c.affectedModes.includes('transit') || c.affectedModes.includes('walk')));
        // A diagnostic pass only. Never return the unrestricted itinerary.
        if (result.length || (closed && plan().length)) return transitError('UTS_CLOSURE');
        return transitError(offline ? 'UTS_LIVE_UNAVAILABLE' : 'UTS_NO_CONNECTION');
      }
      if (offline) for (const route of result) {
        if (route.transitSummary) route.transitSummary.warning =
          'Live UTS updates are unavailable. ' + route.transitSummary.warning;
      }
    }
    if(body.mode==='drive' && process.env.TOMTOM_API_KEY) {
      if(Date.now()-trafficWindow>60000){trafficWindow=Date.now();trafficRequests=0;}
      if(++trafficRequests<=15) {
        try {
          const routes=(await trafficRoutes(origin,destination,process.env.TOMTOM_API_KEY,request)).filter(allowed);
          if(routes.length)result=routes;
        } catch { /* Local routing remains available when a provider fails. */ }
      }
    }
    result??=app.routingEngine.route(body,blocked);
    if(!Array.isArray(result))return reply.code(result.status).send({error:result.error,mode:body.mode});
    const routes=result.filter(allowed);
    if(!routes.length)return reply.code(404).send({error:'No route avoids the current closures. Choose another destination or try later.'});
    return {mode:body.mode,routes:routes.map(route=>({...route,accessibilityRequest:body.accessibility,
      ...(body.mode==='drive'&&!route.traffic?{traffic:{status:'unavailable' as const}}:{})})),
      closuresCheckedAt:restrictions.checkedAt,
      warnings:restrictions.configured?[]:['Live closure information is unavailable. Follow posted signs.'],
      graph:{walkNodes:app.routingEngine.stats.nodes,walkEdges:app.routingEngine.stats.edges}};
  });
}

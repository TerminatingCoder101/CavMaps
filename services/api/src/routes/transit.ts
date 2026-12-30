import type { FastifyInstance } from "fastify";

import { idParams } from "../security/schemas.js";

export function registerTransit(app: FastifyInstance): void {
  app.get('/v1/transit/catalog', async (_req, reply) => {
    const feed=app.store.transit;
    if(!feed)return reply.code(503).send({error:'UTS data has not been imported.'});
    const {trips,services,exceptions,...catalog}=feed;
    return catalog;
  });
  app.get('/v1/transit/live', async (_req, reply) => {
    reply.header('Cache-Control','no-store');
    return app.store.transit ? app.uts.live(app.store.transit) : {status:'unavailable',checkedAt:null,routesCheckedAt:null,vehicles:[],routes:[]};
  });
  app.get<{Params:{id:string}}>('/v1/transit/stops/:id/arrivals',{schema:{params:idParams}},async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    const feed=app.store.transit;
    if(!feed?.stops.some(s=>s.id===req.params.id))return reply.code(404).send({error:'Stop not found.'});
    return app.uts.stopArrivals(feed,req.params.id);
  });
  app.get("/v1/transit/routes", async () => ({
    routes: app.store.busRoutes,
    source: "UVA TransLoc GTFS",
  }));

  app.get("/v1/transit/stops", async () => app.store.busStops);

  app.get("/v1/transit/shapes", async () => app.store.busShapes);

  app.get<{ Params: { id: string } }>(
    "/v1/transit/routes/:id",
    {schema:{params:idParams}},
    async (req, reply) => {
      const route = app.store.busRoutes.find(
        (r) => r.id === req.params.id || r.gtfsRouteId === req.params.id,
      );
      if (!route) return reply.code(404).send({ error: "Route not found" });
      const shapes = {
        type: "FeatureCollection" as const,
        features: app.store.busShapes.features.filter((f) => {
          const props = (f as { properties?: { routeId?: string } }).properties;
          return props?.routeId === route.id;
        }),
      };
      return { route, shapes };
    },
  );
}

import Fastify, { LogController } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { createHash } from 'node:crypto';
import { registerStreetView } from './routes/street-view.js';
import { registerHealth } from './routes/health.js';
import { registerLayers } from './routes/layers.js';
import { registerSearch } from './routes/search.js';
import { registerBuildings } from './routes/buildings.js';
import { registerTransit } from './routes/transit.js';
import { registerRoute } from './routes/route.js';
import { createRoutingEngine, type RoutingEngine } from './routing/engine.js';
import type { DataStore } from './data/store.js';
import { ClosureStore } from './data/closures.js';
import { UtsRealtime } from './transit/realtime.js';

export async function buildApp(store: DataStore, closures = new ClosureStore(), options: { logger?: boolean; rateMax?: number; transitRequest?: typeof fetch } = {}) {
  const production = process.env.NODE_ENV === 'production';
  // Render Free has no private ingress. Reassess before changing plans (docs/SECURITY.md).
  const renderEdgeTls = production && process.env.RENDER === 'true'
    && process.env.RENDER_SERVICE_TYPE === 'web' && process.env.RENDER_EDGE_TLS === 'true';
  const trusted = process.env.TRUSTED_PROXY_CIDRS?.split(',').map(s=>s.trim()).filter(Boolean);
  const app = Fastify({
    logger: options.logger ?? false, logController: new LogController({ disableRequestLogging:true }),
    bodyLimit: 8192, requestTimeout: 15000,
    trustProxy: !renderEdgeTls && trusted?.length ? trusted : false,
    ajv: {customOptions: {coerceTypes:false,removeAdditional:false}},
  });
  await app.register(cors, { origin: process.env.CORS_ORIGIN?.split(',').filter(Boolean) ?? (production ? false : ['http://localhost:3000']), methods:['GET','POST'], credentials:false });
  await app.register(rateLimit, {max:options.rateMax ?? 120,timeWindow:'1 minute',cache:10000,
    errorResponseBuilder:()=>({statusCode:429,error:'Too many requests. Please try again shortly.'})});
  app.addHook('onRequest', async(req,reply)=>{
    reply.header('X-Content-Type-Options','nosniff');
    if(production) {
      reply.header('Strict-Transport-Security','max-age=31536000');
      if(!renderEdgeTls && req.protocol!=='https') return reply.code(426).send({error:'HTTPS is required.'});
    }
  });
  app.setErrorHandler((error,req,reply)=>{
    const code = error && typeof error === 'object' && 'statusCode' in error ? error.statusCode : 500;
    const status = typeof code === 'number' && code >=400 && code<500 ? code : 500;
    if(status===500) req.log.error({requestId:req.id,event:'request_failed'},'Request failed');
    return reply.code(status).send({error:status===400?'Please check the request details.':status===413?'The request is too large.':status===429?'Too many requests. Please try again shortly.':'Unable to load campus information. Please try again.'});
  });
  app.setNotFoundHandler((_req,reply)=>reply.code(404).send({error:'Not found.'}));
  app.addHook('onSend',async(req,reply,payload)=>{
    if(req.method==='GET' && reply.statusCode===200 && typeof payload==='string' && req.routeOptions.url?.startsWith('/v1/') && !reply.getHeader('Cache-Control')) {
      const etag='"'+createHash('sha256').update(payload).digest('hex').slice(0,24)+'"';
      reply.header('ETag',etag).header('Cache-Control','public, max-age=300');
      if(req.headers['if-none-match']===etag) {reply.code(304);return '';}
    } else if(!reply.getHeader('Cache-Control')) reply.header('Cache-Control','no-store');
    return payload;
  });
  app.decorate('store',store);
  app.decorate('routingEngine',createRoutingEngine(store));
  app.decorate('closures',closures);
  app.decorate('uts',new UtsRealtime(options.transitRequest));
  registerHealth(app, renderEdgeTls); registerStreetView(app); registerLayers(app); registerSearch(app);
  registerBuildings(app); registerTransit(app); registerRoute(app);
  app.get('/v1/closures',async(_req,reply)=>{
    reply.header('Cache-Control','no-store');
    return closures.snapshot();
  });
  app.addHook('onClose',async()=>closures.stop());
  return app;
}

declare module 'fastify' {
  interface FastifyInstance {store:DataStore; routingEngine:RoutingEngine; closures:ClosureStore; uts: UtsRealtime;}
}

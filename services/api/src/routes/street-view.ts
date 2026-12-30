import type { FastifyInstance } from "fastify";

import { limits } from "../security/schemas.js";

/** Optional on-demand imagery proxy. Keys and provider error bodies never reach clients. */
export function registerStreetView(app: FastifyInstance, fetchImage: typeof fetch = fetch): void {
  let windowStart = 0, requests = 0;
  app.get<{ Querystring: { lat?: string; lon?: string; heading?: string } }>("/v1/street-view", {config:{rateLimit:limits.image},schema:{querystring:{type:"object",required:["lat","lon"],additionalProperties:false,properties:{lat:{type:"string",maxLength:24},lon:{type:"string",maxLength:24},heading:{type:"string",maxLength:24}}}}}, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const lat=Number(req.query.lat), lon=Number(req.query.lon), heading=Number(req.query.heading ?? 0);
    if (!req.query.lat || !req.query.lon || ![lat,lon,heading].every(Number.isFinite) || lat<38.015 || lat>38.065 || lon< -78.545 || lon> -78.47 || heading<0 || heading>360) {
      return reply.code(400).send({error:"A valid campus location and heading are required"});
    }
    const key=process.env.GOOGLE_STREET_VIEW_API_KEY;
    if (!key) return reply.code(503).send({error:"Street View is not configured"});
    // Global per-process request cap bounds accidental spend; use shared rate limits
    // at the edge before deploying this endpoint across multiple instances.
    if (Date.now()-windowStart>60000) {windowStart=Date.now();requests=0;}
    if (++requests>30) return reply.code(429).send({error:"Picture request limit reached. Try again shortly."});
    const params=new URLSearchParams({location:`${lat},${lon}`,radius:"30",source:"outdoor",key});
    try {
      const metadataResponse=await fetchImage(`https://maps.googleapis.com/maps/api/streetview/metadata?${params}`,{signal:AbortSignal.timeout(8000)});
      if(!metadataResponse.ok) return reply.code(502).send({error:"Picture provider unavailable"});
      const metadata=await metadataResponse.json() as {status:string};
      if(metadata.status==="ZERO_RESULTS") return reply.code(404).send({error:"No nearby outdoor Street View picture"});
      if(metadata.status!=="OK") return reply.code(502).send({error:"Picture provider unavailable"});
      params.set("size","640x320");params.set("heading",String(heading));params.set("fov","90");params.set("return_error_code","true");
      const image=await fetchImage(`https://maps.googleapis.com/maps/api/streetview?${params}`,{signal:AbortSignal.timeout(8000)});
      if(!image.ok || !image.headers.get("content-type")?.startsWith("image/")) return reply.code(502).send({error:"Picture unavailable"});
      return reply.type(image.headers.get("content-type")!).send(Buffer.from(await image.arrayBuffer()));
    } catch { return reply.code(502).send({error:"Picture provider timed out or is unavailable"}); }
  });
}

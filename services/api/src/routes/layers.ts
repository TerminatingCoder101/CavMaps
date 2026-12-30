import type { FastifyInstance } from "fastify";

import { pageQuery } from "../security/schemas.js";

const LAYERS = [
  "buildings",
  "roads",
  "paths",
  "bike",
  "parking",
  "entrances",
  "pois",
  "busStops",
  "busShapes",
] as const;

type LayerKey = (typeof LAYERS)[number];

export function registerLayers(app: FastifyInstance): void {
  app.get("/v1/layers", async () => ({
    layers: LAYERS,
    counts: Object.fromEntries(
      LAYERS.map((k) => [k, app.store[k].features.length]),
    ),
  }));

  app.get<{ Params: { name: string }; Querystring:{limit?:string;offset?:string} }>("/v1/layers/:name", {schema:{params:{type:"object",required:["name"],additionalProperties:false,properties:{name:{type:"string",maxLength:32}}},querystring:pageQuery}}, async (req, reply) => {
    const name = req.params.name as LayerKey;
    if (!LAYERS.includes(name)) {
      return reply.code(404).send({ error: "Unknown layer" });
    }
    const collection=app.store[name];
    const offset=Number(req.query.offset ?? 0);
    const limit=Number(req.query.limit ?? collection.features.length);
    return {...collection,features:collection.features.slice(offset,offset+limit),total:collection.features.length,offset};
  });
}

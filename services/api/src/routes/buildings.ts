import type { FastifyInstance } from "fastify";

import { idParams } from "../security/schemas.js";

export function registerBuildings(app: FastifyInstance): void {
  app.get("/v1/buildings", async () => app.store.buildings);

  app.get<{ Params: { id: string } }>("/v1/buildings/:id", {schema:{params:idParams}}, async (req, reply) => {
    const feature = app.store.buildings.features.find((f) => {
      const props = (f as { properties?: { id?: string } }).properties;
      return props?.id === req.params.id;
    });
    if (!feature) return reply.code(404).send({ error: "Building not found" });
    return feature;
  });
}

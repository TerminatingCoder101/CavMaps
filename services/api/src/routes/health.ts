import type { FastifyInstance } from "fastify";

export function registerHealth(app: FastifyInstance): void {
  app.get("/health", async () => ({
    ok: true,
    service: "cavmaps-api",
    phase: 2,
    dataReady: app.store.searchIndex.length > 0,
    walkGraph: app.routingEngine.stats,
    generatedAt: app.store.manifest?.generatedAt ?? null,
  }));
}

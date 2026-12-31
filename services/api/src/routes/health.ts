import type { FastifyContextConfig, FastifyInstance } from "fastify";

export function registerHealth(app: FastifyInstance, isolateProbes: boolean): void {
  // A route-specific limiter inherits the global limits with a separate counter.
  const config: FastifyContextConfig = isolateProbes ? { rateLimit: {} } : {};
  app.get("/health", { config }, async () => ({
    ok: true,
    service: "cavmaps-api",
    phase: 2,
    dataReady: app.store.searchIndex.length > 0,
    walkGraph: app.routingEngine.stats,
    generatedAt: app.store.manifest?.generatedAt ?? null,
  }));
}

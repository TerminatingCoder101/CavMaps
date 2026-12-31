import type { FastifyInstance } from "fastify";
import { limits } from "../security/schemas.js";
import type { SearchResult } from "@cavmaps/types";

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function scoreMatch(query: string, doc: SearchResult): number {
  const q = normalize(query);
  if (!q) return 0;

  const title = normalize(doc.title);
  const subtitle = normalize(doc.subtitle ?? "");
  const room = doc.roomNumber ? normalize(doc.roomNumber) : "";
  const hay = `${title} ${subtitle} ${room}`;

  if (title === q) return doc.kind === "landmark" ? 110 : 100;
  if (title.startsWith(q)) return 90;
  if (hay.includes(q)) return 80;

  // Token fuzzy: "rice 340" → building rice + room 340
  const tokens = q.split(" ").filter(Boolean);
  let hits = 0;
  for (const t of tokens) {
    if (hay.includes(t)) hits += 1;
  }
  if (hits === 0) {
    // light edit-distance-ish: prefix of any token
    for (const t of tokens) {
      if (title.split(" ").some((w) => w.startsWith(t) && t.length >= 2)) {
        hits += 0.5;
      }
    }
  }
  if (hits === 0) return 0;

  const coverage = hits / tokens.length;
  let score = 40 + coverage * 40;

  // Boost exact room number hits
  if (doc.kind === "room" && tokens.some((t) => t === room)) score += 15;
  if (doc.kind === "building" && tokens.length === 1) score += 5;
  if (doc.kind === "bus_route" && title === q) score += 20;

  return score;
}

export function registerSearch(app: FastifyInstance): void {
  app.get<{ Querystring: { q?: string; limit?: string } }>(
    "/v1/search",
    { config:{rateLimit:limits.search}, schema:{querystring:{type:"object",additionalProperties:false,properties:{q:{type:"string",maxLength:120},limit:{type:"string",pattern:"^(?:[1-9]|[1-3][0-9]|40)$"}}}} },
    async (req) => {
      const q = req.query.q ?? "";
      const limit = Math.min(Number(req.query.limit ?? 12), 40);
      if (!q.trim()) return { query: q, results: [] as SearchResult[] };

      const ranked = app.store.searchIndex
        .map((doc) => ({ ...doc, score: scoreMatch(q, doc) }))
        .filter((d) => d.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      return { query: q, results: ranked };
    },
  );
}

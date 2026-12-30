import { useEffect, useState } from "react";
import { apiGet } from "../lib/api";
import type { SearchResult } from "../lib/types";
import type { BuildingFeature } from "../services/campus";

export function buildingResult(building: BuildingFeature): SearchResult | null {
  const ring = building.geometry.type === "MultiPolygon" ? building.geometry.coordinates[0]?.[0] : building.geometry.coordinates[0];
  const point = building.properties.centroid?.coordinates ?? ring?.[0];
  if (!point) return null;
  return {
    id: building.properties.id,
    kind: "building",
    title: building.properties.name,
    subtitle: building.properties.abbreviation ? `Campus building · ${building.properties.abbreviation}` : "Campus building",
    score: 1,
    position: { type: "Point", coordinates: [point[0]!, point[1]!] },
  };
}

export function usePlaceSearch(query: string, enabled: boolean, buildings: BuildingFeature[]) {
  const [state, setState] = useState<{ results: SearchResult[]; loading: boolean; cached: boolean }>({ results: [], loading: false, cached: false });
  useEffect(() => {
    const term = query.trim();
    if (!enabled || !term) {
      setState({ results: [], loading: false, cached: false });
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setState({ results: [], loading: true, cached: false });
    const timer = setTimeout(async () => {
      try {
        const data = await apiGet<{ results: SearchResult[] }>(`/v1/search?q=${encodeURIComponent(term)}&limit=12`, controller.signal);
        if (!cancelled) setState({ results: data.results, loading: false, cached: false });
      } catch {
        if (cancelled) return;
        const results = buildings
          .filter(b => `${b.properties.name} ${b.properties.abbreviation ?? ""}`.toLowerCase().includes(term.toLowerCase()))
          .slice(0, 12).flatMap(b => { const result = buildingResult(b); return result ? [result] : []; });
        setState({ results, loading: false, cached: true });
      }
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); controller.abort(); };
  }, [query, enabled, buildings]);
  return state;
}

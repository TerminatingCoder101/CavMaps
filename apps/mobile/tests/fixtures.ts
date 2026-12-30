import type { BuildingFeature } from "../src/services/campus";
import type { RouteOption, SearchResult } from "../src/lib/types";

export const rice: SearchResult = { id: "rice", kind: "building", title: "Rice Hall", score: 100, position: { type: "Point", coordinates: [-78.511, 38.031] } };
export const rotunda: SearchResult = { id: "rotunda", kind: "building", title: "The Rotunda", score: 100, position: { type: "Point", coordinates: [-78.503, 38.035] } };
export const buildings: BuildingFeature[] = [rice, rotunda].map(place => ({
  type: "Feature", properties: { id: place.id, name: place.title, abbreviation: place.id === "rice" ? "RICE" : "ROT", centroid: { coordinates: place.position.coordinates } },
  geometry: { type: "Polygon", coordinates: [[place.position.coordinates, [-78.51, 38.032], [-78.512, 38.032], place.position.coordinates]] },
}));
export const route: RouteOption = {
  id: "walk-fastest", label: "Fastest", mode: "walk", distanceMeters: 800, durationSeconds: 600,
  geometry: { type: "LineString", coordinates: [rice.position.coordinates, rotunda.position.coordinates] },
  steps: [
    { instruction: "Follow the walkway", distanceMeters: 800, durationSeconds: 600, mode: "walk", geometry: { type: "LineString", coordinates: [rice.position.coordinates, rotunda.position.coordinates] } },
    { instruction: "Arrive at The Rotunda", distanceMeters: 0, durationSeconds: 0, mode: "walk", maneuver: "arrive", geometry: { type: "LineString", coordinates: [rotunda.position.coordinates] } },
  ],
};

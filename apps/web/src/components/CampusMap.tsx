"use client";

import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { API_URL } from "@/lib/api";
import {
  MAP_CENTER,
  MAP_ZOOM,
  type LayerToggles,
  type SelectedPlace,
} from "@/lib/map-config";
import styles from "./CampusMap.module.css";

const STYLE =
  process.env.NEXT_PUBLIC_MAP_STYLE ??
  "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

type Props = {
  layers: LayerToggles;
  selected: SelectedPlace | null;
  userLocation: [number, number] | null;
  flyTo: { center: [number, number]; zoom?: number } | null;
  onBuildingClick: (place: SelectedPlace) => void;
  highlightRouteId?: string;
  /** GeoJSON LineString coordinates [lon, lat][] for active walking route */
  routeCoords?: number[][] | null;
};

async function loadGeoJson(path: string) {
  const res = await fetch(`${API_URL}${path}`);
  if (!res.ok) throw new Error(path);
  return res.json();
}

export function CampusMap({
  layers,
  selected,
  userLocation,
  flyTo,
  onBuildingClick,
  highlightRouteId,
  routeCoords,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map | null>(null);
  const readyRef = useRef(false);
  const onBuildingClickRef = useRef(onBuildingClick);
  onBuildingClickRef.current = onBuildingClick;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE,
      center: MAP_CENTER,
      zoom: MAP_ZOOM,
      pitch: 0,
      bearing: 0,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 120 }), "bottom-left");

    map.on("load", async () => {
      try {
        const [
          buildings,
          roads,
          paths,
          bike,
          parking,
          busStops,
          busShapes,
          pois,
        ] = await Promise.all([
          loadGeoJson("/v1/layers/buildings"),
          loadGeoJson("/v1/layers/roads"),
          loadGeoJson("/v1/layers/paths"),
          loadGeoJson("/v1/layers/bike"),
          loadGeoJson("/v1/layers/parking"),
          loadGeoJson("/v1/layers/busStops"),
          loadGeoJson("/v1/layers/busShapes"),
          loadGeoJson("/v1/layers/pois"),
        ]);

        map.addSource("buildings", { type: "geojson", data: buildings });
        map.addSource("roads", { type: "geojson", data: roads });
        map.addSource("paths", { type: "geojson", data: paths });
        map.addSource("bike", { type: "geojson", data: bike });
        map.addSource("parking", { type: "geojson", data: parking });
        map.addSource("bus-stops", { type: "geojson", data: busStops });
        map.addSource("bus-shapes", { type: "geojson", data: busShapes });
        map.addSource("pois", { type: "geojson", data: pois });
        map.addSource("selected", {
          type: "geojson",
          data: emptyPoint(),
        });
        map.addSource("user-location", {
          type: "geojson",
          data: emptyPoint(),
        });
        map.addSource("active-route", {
          type: "geojson",
          data: emptyLine(),
        });

        map.addLayer({
          id: "roads-line",
          type: "line",
          source: "roads",
          paint: {
            "line-color": "#b7c0cf",
            "line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.6, 17, 3.2],
            "line-opacity": 0.85,
          },
        });

        map.addLayer({
          id: "paths-line",
          type: "line",
          source: "paths",
          paint: {
            "line-color": "#8aa0b8",
            "line-width": ["interpolate", ["linear"], ["zoom"], 13, 0.5, 17, 2.4],
            "line-opacity": 0.7,
          },
        });

        map.addLayer({
          id: "bike-line",
          type: "line",
          source: "bike",
          layout: { visibility: "none" },
          paint: {
            "line-color": "#0f766e",
            "line-width": 2.2,
            "line-opacity": 0.8,
          },
        });

        map.addLayer({
          id: "parking-fill",
          type: "fill",
          source: "parking",
          filter: ["==", ["geometry-type"], "Polygon"],
          layout: { visibility: "none" },
          paint: {
            "fill-color": "#94a3b8",
            "fill-opacity": 0.25,
          },
        });

        map.addLayer({
          id: "buildings-fill",
          type: "fill",
          source: "buildings",
          paint: {
            "fill-color": "#232d4b",
            "fill-opacity": 0.28,
          },
        });

        map.addLayer({
          id: "buildings-outline",
          type: "line",
          source: "buildings",
          paint: {
            "line-color": "#232d4b",
            "line-width": 1.1,
            "line-opacity": 0.55,
          },
        });

        map.addLayer({
          id: "buildings-label",
          type: "symbol",
          source: "buildings",
          minzoom: 15,
          layout: {
            "text-field": ["get", "name"],
            "text-size": 11,
            "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
            "text-max-width": 10,
            "text-anchor": "center",
          },
          paint: {
            "text-color": "#232d4b",
            "text-halo-color": "rgba(255,255,255,0.9)",
            "text-halo-width": 1.4,
          },
        });

        map.addLayer({
          id: "bus-shapes-line",
          type: "line",
          source: "bus-shapes",
          layout: { visibility: "none", "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": ["coalesce", ["get", "color"], "#e57200"],
            "line-width": 3.5,
            "line-opacity": 0.85,
          },
        });

        map.addLayer({
          id: "bus-stops-circle",
          type: "circle",
          source: "bus-stops",
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 13, 2.5, 17, 5.5],
            "circle-color": "#e57200",
            "circle-stroke-color": "#fff",
            "circle-stroke-width": 1.2,
          },
        });

        map.addLayer({
          id: "pois-circle",
          type: "circle",
          source: "pois",
          paint: {
            "circle-radius": 4,
            "circle-color": "#007681",
            "circle-stroke-color": "#fff",
            "circle-stroke-width": 1,
          },
        });

        map.addLayer({
          id: "selected-point",
          type: "circle",
          source: "selected",
          paint: {
            "circle-radius": 8,
            "circle-color": "#e57200",
            "circle-stroke-width": 3,
            "circle-stroke-color": "#fff",
          },
        });

        map.addLayer({
          id: "active-route-line",
          type: "line",
          source: "active-route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": "#e57200",
            "line-width": 5.5,
            "line-opacity": 0.92,
          },
        });

        map.addLayer({
          id: "user-point",
          type: "circle",
          source: "user-location",
          paint: {
            "circle-radius": 7,
            "circle-color": "#2563eb",
            "circle-stroke-width": 3,
            "circle-stroke-color": "#fff",
          },
        });

        map.on("click", "buildings-fill", (e) => {
          const f = e.features?.[0];
          if (!f || f.geometry.type !== "Polygon") return;
          const props = f.properties as Record<string, string>;
          const coords =
            typeof props.centroid === "string"
              ? (JSON.parse(props.centroid) as { coordinates: [number, number] })
                  .coordinates
              : (props as unknown as { centroid?: { coordinates: [number, number] } })
                  .centroid?.coordinates;
          const center = coords ?? (e.lngLat.toArray() as [number, number]);
          onBuildingClickRef.current({
            id: props.id,
            title: props.name,
            subtitle: props.abbreviation
              ? `Building · ${props.abbreviation}`
              : "Building",
            kind: "building",
            lon: center[0],
            lat: center[1],
            buildingId: props.id,
          });
        });

        map.on("mouseenter", "buildings-fill", () => {
          map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", "buildings-fill", () => {
          map.getCanvas().style.cursor = "";
        });

        readyRef.current = true;
      } catch (err) {
        console.error("Failed to load map layers", err);
      }
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;

    setVisibility(map, "buildings-fill", layers.buildings);
    setVisibility(map, "buildings-outline", layers.buildings);
    setVisibility(map, "buildings-label", layers.buildings);
    setVisibility(map, "paths-line", layers.paths);
    setVisibility(map, "roads-line", layers.roads);
    setVisibility(map, "bike-line", layers.bike);
    setVisibility(map, "parking-fill", layers.parking);
    setVisibility(map, "bus-stops-circle", layers.busStops);
    setVisibility(map, "bus-shapes-line", layers.busRoutes);
    setVisibility(map, "pois-circle", layers.pois);
  }, [layers]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const source = map.getSource("selected") as GeoJSONSource | undefined;
    if (!source) return;
    if (!selected) {
      source.setData(emptyPoint());
      return;
    }
    source.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "Point",
            coordinates: [selected.lon, selected.lat],
          },
        },
      ],
    });
  }, [selected]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !flyTo) return;
    map.flyTo({
      center: flyTo.center,
      zoom: flyTo.zoom ?? Math.max(map.getZoom(), 16),
      essential: true,
      duration: 1100,
    });
  }, [flyTo]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const source = map.getSource("user-location") as GeoJSONSource | undefined;
    if (!source || !userLocation) return;
    source.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: { type: "Point", coordinates: userLocation },
        },
      ],
    });
  }, [userLocation]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    if (!map.getLayer("bus-shapes-line")) return;
    if (highlightRouteId) {
      map.setFilter("bus-shapes-line", [
        "==",
        ["get", "routeId"],
        highlightRouteId,
      ]);
      map.setLayoutProperty("bus-shapes-line", "visibility", "visible");
    } else {
      map.setFilter("bus-shapes-line", null);
    }
  }, [highlightRouteId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const source = map.getSource("active-route") as GeoJSONSource | undefined;
    if (!source) return;
    if (!routeCoords || routeCoords.length < 2) {
      source.setData(emptyLine());
      return;
    }
    source.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: routeCoords },
        },
      ],
    });
    const bounds = new maplibregl.LngLatBounds(
      routeCoords[0] as [number, number],
      routeCoords[0] as [number, number],
    );
    for (const c of routeCoords) {
      bounds.extend(c as [number, number]);
    }
    map.fitBounds(bounds, { padding: 72, duration: 900, maxZoom: 17.5 });
  }, [routeCoords]);

  return <div ref={containerRef} className={styles.map} />;
}

function setVisibility(map: Map, layerId: string, visible: boolean) {
  if (!map.getLayer(layerId)) return;
  map.setLayoutProperty(layerId, "visibility", visible ? "visible" : "none");
}

function emptyPoint() {
  return { type: "FeatureCollection" as const, features: [] };
}

function emptyLine() {
  return { type: "FeatureCollection" as const, features: [] };
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { RouteOption, SearchResult, TravelMode } from "@cavmaps/types";
import { CampusMap } from "./CampusMap";
import { SearchBar } from "./SearchBar";
import { PlaceCard } from "./PlaceCard";
import { LayerControls } from "./LayerControls";
import { LocateButton } from "./LocateButton";
import { DirectionsPanel } from "./DirectionsPanel";
import {
  DEFAULT_LAYERS,
  type LayerToggles,
  type SelectedPlace,
} from "@/lib/map-config";
import { apiGet, apiPost } from "@/lib/api";
import styles from "./MapApp.module.css";

export function MapApp() {
  const [layers, setLayers] = useState<LayerToggles>(DEFAULT_LAYERS);
  const [selected, setSelected] = useState<SelectedPlace | null>(null);
  const [startingPlace, setStartingPlace] = useState<SelectedPlace | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(
    null,
  );
  const [flyTo, setFlyTo] = useState<{
    center: [number, number];
    zoom?: number;
  } | null>(null);
  const [apiOk, setApiOk] = useState<boolean | null>(null);

  const [directionsOpen, setDirectionsOpen] = useState(false);
  const [mode, setMode] = useState<TravelMode>("walk");
  const [routes, setRoutes] = useState<RouteOption[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<{ ok: boolean }>("/health")
      .then((h) => setApiOk(h.ok))
      .catch(() => setApiOk(false));
  }, []);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    const handle = setTimeout(() => {
      apiGet<{ results: SearchResult[] }>(
        `/v1/search?q=${encodeURIComponent(query)}&limit=10`,
      )
        .then((data) => setResults(data.results))
        .catch(() => setResults([]));
    }, 180);
    return () => clearTimeout(handle);
  }, [query]);

  const onSelectResult = useCallback((r: SearchResult) => {
    const [lon, lat] = r.position.coordinates;
    setSelected({
      id: r.id,
      title: r.title,
      subtitle: r.subtitle,
      kind: r.kind,
      lon,
      lat,
      buildingId: r.buildingId,
      roomNumber: r.roomNumber,
      routeId: r.routeId,
    });
    setFlyTo({ center: [lon, lat], zoom: r.kind === "bus_route" ? 14 : 17 });
    setSearchOpen(false);
    setQuery(r.title);
    setDirectionsOpen(false);
    setRoutes([]);
    if (r.kind === "bus_route") {
      setLayers((prev) => ({ ...prev, busRoutes: true, busStops: true }));
    }
  }, []);

  const onMapBuildingClick = useCallback((place: SelectedPlace) => {
    setSelected(place);
    setQuery(place.title);
    setDirectionsOpen(false);
    setRoutes([]);
  }, []);

  const locate = useCallback(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const center: [number, number] = [
          pos.coords.longitude,
          pos.coords.latitude,
        ];
        setUserLocation(center);
        setFlyTo({ center, zoom: 16.5 });
      },
      () => {
        /* permission denied */
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }, []);

  const requestDirections = useCallback(
    async (dest: SelectedPlace, travelMode: TravelMode, origin?: [number, number] | null) => {
      setDirectionsOpen(true);
      setRouteLoading(true);
      setRouteError(null);
      setMode(travelMode);

      const originPoint = startingPlace ? [startingPlace.lon, startingPlace.lat] : origin ?? userLocation ?? ([-78.5035, 38.0336] as [number, number]);
      // Default origin: near New Cabell / central Grounds if location unavailable

      try {
        const data = await apiPost<{ routes: RouteOption[] }>("/v1/route", {
          origin: {
            type: "Point",
            coordinates: originPoint,
          },
          destination: {
            type: "Point",
            coordinates: [dest.lon, dest.lat],
          },
          mode: travelMode,
          alternatives: true,
          accessibility: { avoidStairs: false },
        });
        setRoutes(data.routes);
        setSelectedRouteId(data.routes[0]?.id ?? null);
      } catch (err) {
        setRoutes([]);
        setSelectedRouteId(null);
        setRouteError(err instanceof Error ? err.message : "Routing failed");
      } finally {
        setRouteLoading(false);
      }
    },
    [userLocation, startingPlace],
  );

  const onDirections = useCallback(() => {
    if (!selected) return;
    if (!startingPlace && !userLocation && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const center: [number, number] = [
            pos.coords.longitude,
            pos.coords.latitude,
          ];
          setUserLocation(center);
          void requestDirections(selected, "walk", center);
        },
        () => {
          void requestDirections(selected, "walk", null);
        },
        { enableHighAccuracy: true, timeout: 6000 },
      );
      return;
    }
    void requestDirections(selected, "walk");
  }, [selected, userLocation, startingPlace, requestDirections]);

  const status = useMemo(() => {
    if (apiOk === null) return "Connecting…";
    if (!apiOk) return "API offline — run npm run dev:api";
    return null;
  }, [apiOk]);

  const activeRoute = routes.find((r) => r.id === selectedRouteId) ?? routes[0];
  const routeCoords = activeRoute?.geometry.coordinates ?? null;
  const acceptReroute = useCallback((newRoutes: RouteOption[], selectedId: string) => {
    setRoutes(newRoutes);setSelectedRouteId(selectedId);setStartingPlace(null);
  }, []);
  const followNavigation = useCallback((latitude: number, longitude: number) => {
    setUserLocation([longitude, latitude]);
    setFlyTo({ center: [longitude, latitude], zoom: 18 });
  }, []);

  return (
    <div className={styles.shell}>
      <header className={styles.topChrome}>
        <div className={styles.brandBlock}>
          <span className={styles.brand}>CavMaps</span>
          <span className={styles.brandSub}>University of Virginia</span>
        </div>
        <SearchBar
          query={query}
          onQueryChange={(v) => {
            setQuery(v);
            setSearchOpen(true);
          }}
          results={results}
          open={searchOpen && results.length > 0}
          onSelect={onSelectResult}
          onFocus={() => setSearchOpen(true)}
          onBlur={() => setTimeout(() => setSearchOpen(false), 150)}
        />
      </header>

      <div className={styles.mapStage}>
        <CampusMap
          layers={layers}
          selected={selected}
          userLocation={userLocation}
          flyTo={flyTo}
          onBuildingClick={onMapBuildingClick}
          highlightRouteId={selected?.routeId}
          routeCoords={routeCoords}
        />

        <div className={styles.floatingLeft}>
          <LayerControls layers={layers} onChange={setLayers} />
        </div>

        <div className={styles.floatingRight}>
          <LocateButton onClick={locate} />
        </div>

        {startingPlace && <div className={styles.statusBanner}>
          Starting at {startingPlace.title}. Choose a destination.
          <button type="button" onClick={() => { setStartingPlace(null); setRoutes([]); setDirectionsOpen(false); }}>Use my location</button>
        </div>}
        {status && <div className={styles.statusBanner}>{status}</div>}
      </div>

      {directionsOpen && selected ? (
        <DirectionsPanel
          destinationTitle={selected.title}
          onLocation={followNavigation}
          onRoutes={acceptReroute}
          mode={mode}
          onModeChange={(m) => {
            void requestDirections(selected, m);
          }}
          routes={routes}
          selectedRouteId={selectedRouteId}
          onSelectRoute={setSelectedRouteId}
          loading={routeLoading}
          error={routeError}
          onClose={() => {
            setDirectionsOpen(false);
            setRoutes([]);
            setSelectedRouteId(null);
          }}
        />
      ) : (
        selected && (
          <PlaceCard
            place={selected}
            onStartHere={() => {
              setStartingPlace(selected); setSelected(null); setQuery("");
              setRoutes([]); setDirectionsOpen(false);
            }}
            onClose={() => setSelected(null)}
            onDirections={onDirections}
          />
        )
      )}
    </div>
  );
}

"use client";

import type { RouteOption, TravelMode } from "@cavmaps/types";
import { NavigationPanel } from "./NavigationPanel";
import styles from "./DirectionsPanel.module.css";
import { formatDistance } from "../../../mobile/src/lib/distance";

type Props = {
  destinationTitle: string;
  mode: TravelMode;
  onModeChange: (mode: TravelMode) => void;
  routes: RouteOption[];
  selectedRouteId: string | null;
  onSelectRoute: (id: string) => void;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRoutes: (routes: RouteOption[], selectedId: string) => void;
  onLocation: (latitude: number, longitude: number) => void;
};

const MODES: { id: TravelMode; label: string; ready: boolean }[] = [
  { id: "walk", label: "Walk", ready: true },
  { id: "bike", label: "Bike", ready: true },
  { id: "drive", label: "Drive", ready: true },
  { id: "transit", label: "UTS", ready: true },
];

function formatDuration(seconds: number): string {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

export function DirectionsPanel({
  destinationTitle,
  mode,
  onModeChange,
  routes,
  selectedRouteId,
  onSelectRoute,
  loading,
  error,
  onClose,
  onLocation,
  onRoutes,
}: Props) {
  const active = routes.find((r) => r.id === selectedRouteId) ?? routes[0];

  return (
    <aside className={styles.panel} aria-label="Directions">
      <div className={styles.head}>
        <div>
          <p className={styles.eyebrow}>Directions</p>
          <h2 className={styles.title}>{destinationTitle}</h2>
        </div>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>

      <div className={styles.modes} role="tablist">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            className={mode === m.id ? styles.modeActive : styles.mode}
            disabled={!m.ready}
            onClick={() => onModeChange(m.id)}
            title={m.ready ? m.label : `${m.label} — coming soon`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {mode === "transit" && <p className={styles.status}>UTS schedules support direct trips and one transfer. Check live arrivals in the mobile app or <a href="https://uva.transloc.com/" target="_blank" rel="noreferrer">UVA tracker</a> before boarding.</p>}
      {mode === "drive" && <p className={styles.status}>Parking is not guaranteed. Local fallback routes do not model turn restrictions.</p>}
      {loading && <p className={styles.status}>Finding {mode === "transit" ? "UTS" : mode === "bike" ? "bike" : mode === "drive" ? "driving" : "walking"} routes…</p>}
      {error && <p className={styles.error}>{error}</p>}

      {!loading && !error && routes.length > 0 && (
        <>
          {active && active.mode !== "transit" && <NavigationPanel route={active} onLocation={onLocation} onRoutes={onRoutes} />}
          {active?.transitSummary && <p className={styles.status}>{active.transitSummary.warning}</p>}
          <ul className={styles.routeList}>
            {routes.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className={
                    r.id === active?.id ? styles.routeActive : styles.route
                  }
                  aria-pressed={r.id === active?.id}
                  onClick={() => onSelectRoute(r.id)}
                >
                  <span className={styles.routeLabel}>{r.label}</span>
                  <span className={styles.routeMeta}>
                    {formatDuration(r.durationSeconds)} ·{" "}
                    {formatDistance(r.distanceMeters)}
                  </span>
                  {r.mode === "drive" && <span className={styles.routeMeta}>{r.traffic?.status === "live"
                    ? `TomTom traffic · +${Math.round((r.traffic.delaySeconds ?? 0)/60)} min delay · checked ${new Date(r.traffic.checkedAt!).toLocaleTimeString()}`
                    : "Live traffic unavailable · estimated time"}</span>}
                  {r.transitSummary && <span className={styles.routeMeta}>Estimated arrival {new Date(r.transitSummary.arrivalAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {r.transfers ? `${r.transfers} transfer` : 'Direct bus'}</span>}
                  {r.accessibility && !r.accessibility.stairs && (
                    <span className={styles.badge}>No stairs</span>
                  )}
                </button>
              </li>
            ))}
          </ul>

          {active && (
            <ol className={styles.steps}>
              {active.steps.map((s, i) => (
                <li key={`${s.maneuver}-${i}`}>
                  <span className={styles.stepText}>{s.instruction}</span>
                  {s.distanceMeters > 0 && (
                    <span className={styles.stepDist}>
                      {formatDistance(s.distanceMeters)}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </aside>
  );
}

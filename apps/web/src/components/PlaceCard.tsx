"use client";

import type { SelectedPlace } from "@/lib/map-config";
import styles from "./PlaceCard.module.css";

type Props = {
  place: SelectedPlace;
  onClose: () => void;
  onDirections: () => void;
  onStartHere: () => void;
};

export function PlaceCard({ place, onClose, onDirections, onStartHere }: Props) {
  return (
    <aside className={styles.card} aria-label="Place details">
      <div className={styles.head}>
        <div>
          <p className={styles.kind}>{place.kind.replace("_", " ")}</p>
          <h2 className={styles.title}>{place.title}</h2>
          {place.subtitle && <p className={styles.sub}>{place.subtitle}</p>}
        </div>
        <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>

      <div className={styles.meta}>
        <span>
          {place.lat.toFixed(5)}, {place.lon.toFixed(5)}
        </span>
        {place.roomNumber && (
          <span className={styles.chip}>Indoor routing architecture ready</span>
        )}
      </div>

      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={onDirections}>
          Directions
        </button>
        <button type="button" className={styles.secondary} onClick={onStartHere}>Start here</button>
        <button type="button" className={styles.secondary} onClick={onClose}>
          Done
        </button>
      </div>
      <p className={styles.note}>
        Walk, bike, or drive between campus buildings. Bike routes include walking
        access; indoor access is approximate. Choose UTS for schedule-based bus trips.
      </p>
    </aside>
  );
}

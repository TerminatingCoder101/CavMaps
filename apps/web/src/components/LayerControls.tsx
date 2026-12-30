"use client";

import type { LayerToggles } from "@/lib/map-config";
import styles from "./LayerControls.module.css";

type Props = {
  layers: LayerToggles;
  onChange: (next: LayerToggles) => void;
};

const LABELS: { key: keyof LayerToggles; label: string }[] = [
  { key: "buildings", label: "Buildings" },
  { key: "paths", label: "Paths" },
  { key: "roads", label: "Roads" },
  { key: "bike", label: "Bike" },
  { key: "busStops", label: "Bus stops" },
  { key: "busRoutes", label: "UTS routes" },
  { key: "parking", label: "Parking" },
  { key: "pois", label: "POIs" },
];

export function LayerControls({ layers, onChange }: Props) {
  return (
    <div className={styles.panel} aria-label="Map layers">
      <p className={styles.title}>Layers</p>
      <ul className={styles.list}>
        {LABELS.map(({ key, label }) => (
          <li key={key}>
            <label className={styles.row}>
              <input
                type="checkbox"
                checked={layers[key]}
                onChange={(e) =>
                  onChange({ ...layers, [key]: e.target.checked })
                }
              />
              <span>{label}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

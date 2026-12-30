"use client";

import type { SearchResult } from "@cavmaps/types";
import styles from "./SearchBar.module.css";

type Props = {
  query: string;
  onQueryChange: (v: string) => void;
  results: SearchResult[];
  open: boolean;
  onSelect: (r: SearchResult) => void;
  onFocus: () => void;
  onBlur: () => void;
};

export function SearchBar({
  query,
  onQueryChange,
  results,
  open,
  onSelect,
  onFocus,
  onBlur,
}: Props) {
  return (
    <div className={styles.wrap}>
      <div className={styles.field}>
        <svg
          className={styles.icon}
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden
        >
          <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
          <path
            d="M20 20l-3.5-3.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
        <input
          className={styles.input}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder="Search buildings, rooms, stops…"
          aria-label="Search campus"
          autoComplete="off"
        />
        {query && (
          <button
            type="button"
            className={styles.clear}
            onClick={() => onQueryChange("")}
            aria-label="Clear search"
          >
            ×
          </button>
        )}
      </div>

      {open && (
        <ul className={styles.results} role="listbox">
          {results.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className={styles.result}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSelect(r)}
              >
                <span className={styles.resultKind}>{labelKind(r.kind)}</span>
                <span className={styles.resultTitle}>{r.title}</span>
                {r.subtitle && (
                  <span className={styles.resultSub}>{r.subtitle}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function labelKind(kind: SearchResult["kind"]): string {
  switch (kind) {
    case "building":
      return "Building";
    case "room":
      return "Room";
    case "bus_stop":
      return "Stop";
    case "bus_route":
      return "Route";
    case "parking":
      return "Parking";
    case "dining":
      return "Dining";
    case "library":
      return "Library";
    default:
      return "Place";
  }
}

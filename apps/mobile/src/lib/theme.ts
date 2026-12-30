import { UVA_CAMPUS_BOUNDS } from "./types";

export const MAP_CENTER = {
  latitude: UVA_CAMPUS_BOUNDS.center[1],
  longitude: UVA_CAMPUS_BOUNDS.center[0],
};

export const COLORS = {
  navy: "#232D4B",
  orange: "#E57200",
  teal: "#007681",
  ink: "#141820",
  muted: "#5C6578",
  surface: "#FFFFFF",
  border: "rgba(35,45,75,0.12)",
} as const;

/** Shared colors for the floating map controls and the dark map sheet. */
export const MAP_UI = {
  text: "#F7F8FA",
  secondary: "#B5B9C0",
  surface: "#272B30",
  card: "rgba(255,255,255,0.075)",
  separator: "rgba(255,255,255,0.12)",
  blue: "#449BFF",
  green: "#34C77B",
  warning: "#FFD39A",
} as const;

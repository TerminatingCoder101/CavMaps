/** Shared UI tokens for CavMaps (Apple Maps–inspired, UVA-accented). */
export const theme = {
  colors: {
    navy: "#232D4B",
    orange: "#E57200",
    blue: "#007681",
    surface: "#FFFFFF",
    surfaceMuted: "rgba(255,255,255,0.92)",
    ink: "#1A1A1A",
    muted: "#6B7280",
    border: "rgba(0,0,0,0.08)",
    shadow: "rgba(15, 23, 42, 0.12)",
    mapOverlay: "rgba(35, 45, 75, 0.06)",
  },
  radius: {
    card: 16,
    control: 12,
    pill: 999,
  },
  fonts: {
    display: '"SF Pro Display", "Segoe UI", system-ui, sans-serif',
    text: '"SF Pro Text", "Segoe UI", system-ui, sans-serif',
  },
} as const;

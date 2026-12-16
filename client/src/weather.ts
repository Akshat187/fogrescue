// Pure Fog watch helpers (unit-tested in tests/weather.test.ts): refresh
// cadence, risk filtering, legend, and the schematic India outline.
// The fog-risk bands are a FogRescue indicator derived from visibility
// only — not an official IMD, DGCA or airport warning (docs/WEATHER.md).

/** Auto-refresh cadence; matches the server's 10-minute weather cache. */
export const WEATHER_REFRESH_MS = 600_000;

/**
 * Auto-refresh only while the page is actually being looked at: pause when
 * the tab is hidden or the device is offline. Returning false from
 * react-query's refetchInterval disables the timer; refetchOnWindowFocus /
 * refetchOnReconnect then catch up when the passenger comes back.
 */
export function weatherRefetchInterval(state: { visibilityState: string; online: boolean }): number | false {
  return state.visibilityState === "visible" && state.online ? WEATHER_REFRESH_MS : false;
}

/** Last successful provider fetch from actual ok reports' fetchedAt.
 * Never use a batch generatedAt for this: it advances even when every
 * report is cached/retained after a provider failure. Unavailable
 * entries (fetchedAt = request time) are excluded. */
export function lastSuccessfulFetchAt(
  entries: { status?: string; fetchedAt?: string | null }[],
): number | null {
  const times = entries
    .filter((e) => e.status === "ok" && e.fetchedAt)
    .map((e) => Date.parse(e.fetchedAt!))
    .filter((t) => Number.isFinite(t));
  return times.length ? Math.max(...times) : null;
}
export function oldestSuccessfulFetchAt(
  entries: { status?: string; fetchedAt?: string | null }[],
): number | null {
  const times = entries
    .filter((e) => e.status === "ok" && e.fetchedAt)
    .map((e) => Date.parse(e.fetchedAt!))
    .filter((t) => Number.isFinite(t));
  return times.length ? Math.min(...times) : null;
}

export type FogRiskBand = "severe" | "high" | "moderate" | "low" | "unknown";
export type WeatherRiskFilter = FogRiskBand | "all";

export function filterWeatherEntries<T extends { fogRisk: string }>(entries: T[], filter: WeatherRiskFilter): T[] {
  return filter === "all" ? [...entries] : entries.filter((e) => e.fogRisk === filter);
}

export const RISK_COLORS: Record<FogRiskBand, string> = {
  severe: "#b91c1c",
  high: "#c2410c",
  moderate: "#b45309",
  low: "#15803d",
  unknown: "#80716b",
};

/** Legend rows: band, visibility threshold, plain meaning. */
export const RISK_LEGEND: { band: FogRiskBand; label: string; threshold: string }[] = [
  { band: "severe", label: "Severe", threshold: "visibility below 550 m" },
  { band: "high", label: "High", threshold: "visibility 550-999 m" },
  { band: "moderate", label: "Moderate", threshold: "visibility 1,000-2,999 m" },
  { band: "low", label: "Low", threshold: "visibility 3,000 m or more" },
  { band: "unknown", label: "Unavailable / unknown", threshold: "visibility not reported — nothing guessed" },
];

export const FOG_RISK_INDICATOR_LABEL =
  "FogRescue fog-risk indicator (not an official IMD, DGCA or airport warning)";

// Schematic map projection: simple lon/lat scaling into a 295x310 viewBox.
// No map tiles, no CDN. The outline below is a hand-drawn schematic for
// orientation only — NOT an official or survey boundary depiction.
export function projectIndia(lat: number, lon: number): { x: number; y: number } {
  return { x: (lon - 68) * 10, y: (37.5 - lat) * 10 };
}

/** Rough India outline as [lon, lat] points, clockwise from Kashmir. */
export const INDIA_OUTLINE_LONLAT: [number, number][] = [
  [74.0, 34.6], [75.8, 35.6], [78.0, 35.0], [78.9, 33.8], [79.4, 32.4],
  [80.3, 30.8], [82.0, 29.6], [84.5, 28.3], [87.0, 27.9], [88.1, 27.9],
  [89.6, 26.9], [92.0, 27.9], [95.0, 29.3], [97.4, 28.2], [96.2, 27.2],
  [94.8, 25.6], [94.6, 24.0], [92.9, 23.9], [92.3, 22.0], [91.0, 22.2],
  [89.1, 21.7], [87.1, 21.6], [86.4, 20.1], [84.9, 18.3], [82.3, 16.5],
  [80.3, 13.5], [79.9, 10.3], [77.6, 8.1], [76.2, 9.9], [75.8, 11.3],
  [74.8, 13.3], [73.5, 15.9], [72.9, 18.9], [72.7, 20.7], [70.2, 20.7],
  [69.0, 22.2], [68.2, 23.7], [69.6, 24.6], [70.1, 26.8], [69.6, 28.3],
  [71.1, 29.4], [72.6, 30.2], [74.4, 31.6], [73.9, 33.0],
];

export function indiaOutlinePath(): string {
  return INDIA_OUTLINE_LONLAT.map(([lon, lat], i) => {
    const { x, y } = projectIndia(lat, lon);
    return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ") + " Z";
}

/** Airport search: matches city, IATA/ICAO code or airport name (case-insensitive). Empty query returns all. */
export function searchWeatherEntries<T extends { airport: { iata: string; icao?: string; city: string; name?: string } }>(entries: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter((e) => [e.airport.city, e.airport.iata, e.airport.icao ?? "", e.airport.name ?? ""].some((s) => s.toLowerCase().includes(q)));
}

/** Visibility bar fill % on a square-root scale capped at 10 km, so fog
 * values (100-1,000 m) stay visible next to clear-sky 10 km+. Null = no bar. */
export const FRESHNESS_DEFINITION =
  "Fresh = observed within 60 minutes · Recent = 61–180 minutes · Stale = over 180 minutes or retained after a failed refresh · Unknown = no observation time.";

/** Passenger wording: reported values are not a promise of exact conditions
 * at the gate, so round the headline figure and keep the reported value. */
export function formatVisibility(visibilityM: number | null | undefined): string {
  if (visibilityM == null || !Number.isFinite(visibilityM) || visibilityM < 0) return "Visibility not reported";
  if (visibilityM >= 10000) return "Reported visibility 10 km or more";
  const rounded = Math.max(50, Math.round(visibilityM / 50) * 50);
  return rounded === visibilityM
    ? `Reported visibility about ${visibilityM.toLocaleString("en-IN")} m`
    : `Reported visibility about ${rounded.toLocaleString("en-IN")} m (reported ${visibilityM.toLocaleString("en-IN")} m)`;
}

export function visibilityBarPct(visibilityM: number | null | undefined): number | null {
  if (visibilityM == null || !Number.isFinite(visibilityM) || visibilityM < 0) return null;
  return Math.min(100, Math.round(Math.sqrt(Math.min(visibilityM, 10000) / 10000) * 100));
}

/** 3D fog map: pillar height by indicator band (severe tallest).
 * Heights capped at 22: taller pillars made north-cluster tops converge
 * (ATQ severe top landed on SXR low top, stealing hover — live-verified
 * 14 Dec 2026). Worst case ATQ-severe vs SXR-low tops stay >7 units apart. */
export function fogPillarHeight(band: string): number {
  return band === "severe" ? 22 : band === "high" ? 17 : band === "moderate" ? 12 : band === "low" ? 7 : 4;
}

/** Label offsets (dx, dy, anchor) so close airports never overlap:
 * BOM/PNQ (Mumbai/Pune) and BLR with HYD/MAA are the tight clusters. */
export const MAP_LABEL_OFFSETS: Record<string, { dx: number; dy: number; anchor: "start" | "end" | "middle" }> = {
  BOM: { dx: -9, dy: 2, anchor: "end" },
  PNQ: { dx: 9, dy: 10, anchor: "start" },
  BLR: { dx: -9, dy: 8, anchor: "end" },
  HYD: { dx: 9, dy: -4, anchor: "start" },
  MAA: { dx: 9, dy: 6, anchor: "start" },
  DEL: { dx: 10, dy: 2, anchor: "start" },
  LKO: { dx: 9, dy: 8, anchor: "start" },
  // North cluster: pillar tops converge (SXR/ATQ/IXC/DEL), so spread
  // labels left/right instead of stacking them on the pillar tops.
  SXR: { dx: 10, dy: 3, anchor: "start" },
  ATQ: { dx: -10, dy: 3, anchor: "end" },
  IXC: { dx: 10, dy: -3, anchor: "start" },
  JAI: { dx: -10, dy: 4, anchor: "end" },
  CCU: { dx: 9, dy: 4, anchor: "start" },
  PAT: { dx: 9, dy: -6, anchor: "start" },
};
export function mapLabelOffset(iata: string) {
  return MAP_LABEL_OFFSETS[iata] ?? { dx: 9, dy: 3, anchor: "start" as const };
}

/** Realistic 3D relief map: pin positions (% of image) calibrated to the
 * embedded terrain artwork (client/src/mapImage.ts). Schematic relief for
 * orientation, not an official boundary; pins carry live visibility. */
export const REAL3D_PIN_POSITIONS: Record<string, { x: number; y: number }> = {
  SXR: { x: 24, y: 14 }, ATQ: { x: 19, y: 19 }, IXC: { x: 36, y: 17 },
  DEL: { x: 33, y: 25 }, JAI: { x: 24, y: 30 }, LKO: { x: 47, y: 28 },
  PAT: { x: 58, y: 31 }, IXB: { x: 76, y: 30 }, GAU: { x: 88, y: 29 },
  AMD: { x: 18, y: 38 }, CCU: { x: 72, y: 40 }, BBI: { x: 63, y: 47 },
  BOM: { x: 24, y: 47 }, PNQ: { x: 28, y: 49 }, HYD: { x: 38, y: 52 },
  GOI: { x: 21, y: 57 }, BLR: { x: 37, y: 64 }, MAA: { x: 46, y: 65 },
  COK: { x: 34, y: 72 }, TRV: { x: 37, y: 78 },
};
export function real3dPinPosition(iata: string, lat: number, lon: number) {
  return REAL3D_PIN_POSITIONS[iata] ?? { x: Math.min(96, Math.max(4, (lon - 68) * 3.2)), y: Math.min(94, Math.max(6, (37.5 - lat) * 2.9)) };
}
/** Pin stem height (px) by band: severe tallest, unknown shortest. */
export function fogPinStemPx(band: string): number {
  return band === "severe" ? 34 : band === "high" ? 26 : band === "moderate" ? 19 : band === "low" ? 12 : 8;
}

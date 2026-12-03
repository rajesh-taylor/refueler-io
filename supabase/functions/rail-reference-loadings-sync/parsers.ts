// rail-reference-loadings-sync · parsers (moved out of index.ts in Clean-up-Fuzz-1, Dec 2026). Fuzz-tested.

export function toNumberOrNull(v: unknown): number | null {
  if (typeof v !== "number" && (typeof v !== "string" || !v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function toStringOrNull(v: unknown): string | null {
  if (typeof v === "string") return v === "" ? null : v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return null; // objects/arrays are not field values
}

/** Finds the record array in the feed: a top-level array, or the first array of objects in an object. */
export function findLoadingRecords(bodyText: string): { records: Record<string, unknown>[]; shape: string; parseError?: string } {
  let json: unknown;
  try { json = JSON.parse(bodyText); } catch { return { records: [], shape: "unknown", parseError: "Response was not valid JSON" }; }
  const isRecord = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  if (Array.isArray(json)) return { records: json.filter(isRecord) as Record<string, unknown>[], shape: "json" };
  if (isRecord(json)) {
    for (const v of Object.values(json as Record<string, unknown>)) {
      if (Array.isArray(v) && v.length && isRecord(v[0])) return { records: v.filter(isRecord) as Record<string, unknown>[], shape: "json" };
    }
  }
  return { records: [], shape: "unknown" };
}

// CC-43: real field names confirmed directly from live payload.
export function mapLoadingRecord(r: Record<string, unknown>) {
  return {
    day_name: toStringOrNull(r["Day_Name"]),
    tiploc_code: toStringOrNull(r["Tiploc_Code"]),
    route_number: toStringOrNull(r["Route_Number"]),
    location_name: toStringOrNull(r["Location_Name"]),
    departure_time: toStringOrNull(r["Departure_Time"]),
    total_seating_capacity: toNumberOrNull(r["Total_Seating_Capacity"]),
    total_standing_capacity: toNumberOrNull(r["Total_Standing_Capacity"]),
    avg_occupancy_pct: toNumberOrNull(r["Avg_Occupancy_Percentage"]),
    total_cumulative_passenger_loading: toNumberOrNull(r["Total_Cumulative_Passenger_Loading"]),
    occupancy_indicator: toStringOrNull(r["Adjusted_Occupancy_Percentage_Indicator"]),
    raw_data: r,
  };
}

/** Natural keys (tiploc, route, departure, day) seen more than once in a batch. */
export function duplicateLoadingKeys(rows: Array<{ tiploc_code: string | null; route_number: string | null; departure_time: string | null; day_name: string | null }>): string[] {
  const seen = new Set<string>();
  const dupes: string[] = [];
  for (const row of rows) {
    const k = JSON.stringify([row.tiploc_code, row.route_number, row.departure_time, row.day_name]);
    if (seen.has(k)) dupes.push(k);
    seen.add(k);
  }
  return dupes;
}

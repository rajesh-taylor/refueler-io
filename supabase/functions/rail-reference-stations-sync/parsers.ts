// rail-reference-stations-sync · parsers (moved out of index.ts in Clean-up-Fuzz-1, Dec 2026). Fuzz-tested.

export function detectRecordTag(xml: string): string | null {
  const knownTagCount = (xml.match(/<Station[ >]/g) || []).length;
  if (knownTagCount > 1) return "Station";
  const counts: Record<string, number> = {};
  const re = /<([A-Za-z_][\w:.-]*)[ >\/]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const tag = m[1].split(":").pop()!;
    if (tag.toLowerCase() === "xml") continue;
    counts[tag] = (counts[tag] || 0) + 1;
  }
  const candidates = Object.entries(counts).filter(([, c]) => c > 1);
  if (!candidates.length) return null;
  candidates.sort((a, b) => b[1] - a[1]);
  return candidates[0][0];
}

/**
 * Fix CC-41 (v7): KEEP FIRST occurrence of each leaf tag, not last.
 * Root cause confirmed via raw blockStart inspection: at least 3 of the 25 station blocks
 * (Ockendon, East Tilbury, West Horndon) contain a SECOND <CrsCode> tag nested deeper in the
 * block — almost certainly a cross-reference to a connecting/replacement-bus station — that
 * was silently overwriting the station's own genuine CrsCode because the previous version kept
 * the LAST match for any repeated tag name. The station's own identity fields (CrsCode, Name)
 * always appear near the top of its block, before any such nested reference, so first-occurrence
 * is the correct precedence.
 */
export function flattenLeafTags(block: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  const re = /<([A-Za-z_][\w:.-]*)>([^<]*)<\/\1>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    const key = m[1].split(":").pop()!;
    const val = m[2].trim();
    if (!val.length) continue;
    if (Object.hasOwn(out, key)) continue; // first occurrence wins
    out[key] = val;
  }
  return out;
}

export function pick(obj: Record<string, string>, candidates: string[]): string | null {
  const lower = new Map<string, string>();
  for (const k of Object.keys(obj)) lower.set(k.toLowerCase(), obj[k]);
  for (const c of candidates) {
    const v = lower.get(c.toLowerCase());
    if (v !== undefined) return v;
  }
  return null;
}

function finiteOrNull(v: string | null): number | null {
  if (v === null || !v.trim()) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export type StationRow = {
  crs_code: string | null; station_name: string | null; tiploc: string | null;
  national_location_code: string | null; coords_lat: number | null; coords_lng: number | null;
  raw_data: Record<string, string>; _station_operator: string;
};

/** Every <tag>…</tag> block in the feed as a station row. */
export function parseStationRows(bodyText: string, tag: string): StationRow[] {
  const t = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); // tag names may contain '.'
  const blockRe = new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)<\/${t}>`, "g");
  const allRows: StationRow[] = [];
  let bm: RegExpExecArray | null;
  while ((bm = blockRe.exec(bodyText))) {
    const flat = flattenLeafTags(bm[1]);
    const lat = pick(flat, ["Latitude", "Lat"]);
    const lng = pick(flat, ["Longitude", "Lng", "Long"]);
    allRows.push({
      crs_code: pick(flat, ["CrsCode", "CRSCode", "Crs"]),
      station_name: pick(flat, ["Name", "StationName"]),
      tiploc: pick(flat, ["Tiploc", "TiplocCode"]),
      national_location_code: pick(flat, ["NationalLocationCode", "Nlc"]),
      coords_lat: finiteOrNull(lat),
      coords_lng: finiteOrNull(lng),
      raw_data: flat,
      _station_operator: (pick(flat, ["StationOperator"]) || "").trim().toUpperCase(),
    });
  }
  return allRows;
}

/** crs_code values that appear more than once. */
export function duplicateCrsCodes(rows: Array<{ crs_code: string | null }>): string[] {
  const counts = new Map<string, number>();
  for (const r of rows) if (r.crs_code) counts.set(r.crs_code, (counts.get(r.crs_code) ?? 0) + 1);
  return [...counts].filter(([, c]) => c > 1).map(([k]) => k);
}

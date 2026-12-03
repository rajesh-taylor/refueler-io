import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
// Legacy-Keys-2 (Dec 2026): new API keys. The legacy env names are a fallback only
// until the legacy keys are switched off (14 Dec 2026), then go in step 8.
const SECRET_KEYS: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const PUBLISHABLE_KEYS: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
const SERVICE_ROLE_KEY = SECRET_KEYS["default"] ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Manual calls only (Rajesh, by hand): the caller sends the secret key named "ops"
// in the apikey header. No "ops" key yet = every call refused (fail closed).
// Deployed with verify_jwt = false: new keys are not JWTs.
async function isOpsCaller(req: Request): Promise<boolean> {
  const expected = SECRET_KEYS['ops']
  if (!expected) return false
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(req.headers.get('apikey') ?? '')),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ])
  const x = new Uint8Array(a), y = new Uint8Array(b)
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

async function getSecret(name: string): Promise<string> {
  const { data, error } = await supabase.rpc("get_decrypted_secret", { secret_name: name });
  if (error || !data) throw new Error(`Could not retrieve secret ${name}: ${error?.message ?? "no value"}`);
  return data as string;
}

const TOC = "CC";
const STATIONS_URL = `https://api1.raildata.org.uk/1010-knowlegebase-stations-xml-feed1_1/4.0/stations-${TOC}.xml`;

function detectRecordTag(xml: string): string | null {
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
function flattenLeafTags(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /<([A-Za-z_][\w:.-]*)>([^<]*)<\/\1>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    const key = m[1].split(":").pop()!;
    const val = m[2].trim();
    if (!val.length) continue;
    if (key in out) continue; // first occurrence wins
    out[key] = val;
  }
  return out;
}

function pick(obj: Record<string, string>, candidates: string[]): string | null {
  const lowerMap: Record<string, string> = {};
  for (const k of Object.keys(obj)) lowerMap[k.toLowerCase()] = obj[k];
  for (const c of candidates) {
    if (lowerMap[c.toLowerCase()] !== undefined) return lowerMap[c.toLowerCase()];
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (!(await isOpsCaller(req))) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
  }

  const diagnostic: Record<string, unknown> = { toc: TOC, url: STATIONS_URL };

  try {
    const apiKey = await getSecret("RDM_STATIONS_CONSUMER_KEY");
    const resp = await fetch(STATIONS_URL, { headers: { "x-apikey": apiKey } });
    const bodyText = await resp.text();
    diagnostic.httpStatus = resp.status;
    diagnostic.responseBytes = bodyText.length;

    if (!resp.ok) {
      diagnostic.ok = false;
      return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" } });
    }

    const tag = detectRecordTag(bodyText);
    diagnostic.detectedRecordTag = tag;
    if (!tag) {
      diagnostic.ok = false;
      diagnostic.note = "Could not auto-detect a repeating record tag.";
      return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" } });
    }

    const blockRe = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\/${tag}>`, "g");
    const allRows: Array<Record<string, unknown> & { _station_operator: string }> = [];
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
        coords_lat: lat ? Number(lat) : null,
        coords_lng: lng ? Number(lng) : null,
        raw_data: flat,
        _station_operator: (pick(flat, ["StationOperator"]) || "").trim().toUpperCase(),
      });
    }

    diagnostic.totalRecordsInFeed = allRows.length;

    const ccRowsRaw = allRows.filter((r) => r._station_operator === "CC");
    diagnostic.allCcPairs = ccRowsRaw.map((r) => ({ crs_code: r.crs_code, station_name: r.station_name }));

    const codeCounts: Record<string, number> = {};
    for (const r of ccRowsRaw) {
      const c = r.crs_code as string | null;
      if (!c) continue;
      codeCounts[c] = (codeCounts[c] || 0) + 1;
    }
    const dupedCodes = Object.entries(codeCounts).filter(([, c]) => c > 1).map(([k]) => k);
    diagnostic.duplicateCrsCodes = dupedCodes;
    diagnostic.recordsFound = ccRowsRaw.length;

    if (dupedCodes.length > 0) {
      diagnostic.ok = false;
      diagnostic.note = `Refusing to write: ${dupedCodes.length} crs_code value(s) still duplicated (${dupedCodes.join(", ")}). Table left untouched.`;
      return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" } });
    }

    const rows = ccRowsRaw.map(({ _station_operator, ...rest }) => rest);

    if (rows.length === 0) {
      diagnostic.ok = false;
      diagnostic.note = `Detected tag "${tag}", found ${allRows.length} total records, but zero had StationOperator === "CC".`;
      return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" } });
    }

    const { error: delErr } = await supabase.from("rail_reference_stations").delete().neq("id", "00000000-0000-0000-0000-000000000000");
    if (delErr) throw delErr;

    const CHUNK = 500;
    let inserted = 0;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const { error: insErr } = await supabase.from("rail_reference_stations").insert(chunk);
      if (insErr) throw insErr;
      inserted += chunk.length;
    }

    diagnostic.ok = true;
    diagnostic.inserted = inserted;
    return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    diagnostic.ok = false;
    diagnostic.error = e instanceof Error ? e.message : JSON.stringify(e);
  }
  return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" }, status: 500 });
});

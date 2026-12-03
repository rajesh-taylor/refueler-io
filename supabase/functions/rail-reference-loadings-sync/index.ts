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

// Confirmed CC-40: base URL, no path/query params required for a plain pull.
const LOADINGS_URL = "https://api1.raildata.org.uk/1075-average-passenger-loadings1_0/api/PassengerLoadingService";

function toNumberOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}

function toStringOrNull(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  return String(v);
}

Deno.serve(async (req: Request) => {
  if (!(await isOpsCaller(req))) {
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
  }

  const diagnostic: Record<string, unknown> = { url: LOADINGS_URL };

  try {
    const apiKey = await getSecret("RDM_LOADINGS_CONSUMER_KEY");
    const resp = await fetch(LOADINGS_URL, { headers: { "x-apikey": apiKey } });
    const bodyText = await resp.text();
    diagnostic.httpStatus = resp.status;
    diagnostic.responseBytes = bodyText.length;

    if (!resp.ok) {
      diagnostic.ok = false;
      diagnostic.rawSnippet = bodyText.slice(0, 3000);
      return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" } });
    }

    let records: Record<string, unknown>[] = [];
    let shape = "unknown";

    try {
      const json = JSON.parse(bodyText);
      if (Array.isArray(json)) {
        records = json as Record<string, unknown>[];
        shape = "json";
      } else if (json && typeof json === "object") {
        for (const v of Object.values(json as Record<string, unknown>)) {
          if (Array.isArray(v) && v.length && typeof v[0] === "object") {
            records = v as Record<string, unknown>[];
            shape = "json";
            break;
          }
        }
      }
    } catch {
      diagnostic.parseError = "Response was not valid JSON";
    }

    diagnostic.detectedShape = shape;
    diagnostic.recordsFound = records.length;
    diagnostic.sampleRawRecord = records[0] ?? null;

    if (records.length === 0) {
      diagnostic.ok = false;
      diagnostic.note = "No records found in response — inspect rawSnippet.";
      diagnostic.rawSnippet = bodyText.slice(0, 3000);
      return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" } });
    }

    // CC-43: real field names confirmed directly from live payload — no more guessing
    // against assumed candidates (that's what produced the all-NULL rows in CC-41).
    const rows = records.map((r) => ({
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
    }));

    diagnostic.sampleMappedRow = rows[0];

    // Safe-mode guard (CC-41 §4j pattern): refuse to write if the natural key
    // (tiploc_code, route_number, departure_time, day_name) is duplicated within
    // this batch — that would indicate the key assumption is wrong, not that
    // dedup is safe to do silently.
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const row of rows) {
      const k = `${row.tiploc_code}|${row.route_number}|${row.departure_time}|${row.day_name}`;
      if (seen.has(k)) dupes.push(k);
      seen.add(k);
    }
    if (dupes.length > 0) {
      diagnostic.ok = false;
      diagnostic.note = "Safe-mode guard tripped: duplicate natural keys found in parsed batch. Refusing to write.";
      diagnostic.duplicateKeys = dupes.slice(0, 20);
      diagnostic.duplicateCount = dupes.length;
      return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" }, status: 409 });
    }

    // Upsert on the verified natural key (CC-43) rather than delete+insert —
    // safe because the key has been confirmed unique, unlike stations which
    // needed the delete+insert + duplicate-refusal pattern instead.
    const CHUNK = 500;
    let upserted = 0;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const { error: upErr } = await supabase
        .from("rail_reference_loadings")
        .upsert(chunk, { onConflict: "tiploc_code,route_number,departure_time,day_name" });
      if (upErr) throw upErr;
      upserted += chunk.length;
    }

    diagnostic.ok = true;
    diagnostic.upserted = upserted;
    return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    diagnostic.ok = false;
    diagnostic.error = String(e);
    return new Response(JSON.stringify(diagnostic, null, 2), { headers: { "Content-Type": "application/json" }, status: 500 });
  }
});

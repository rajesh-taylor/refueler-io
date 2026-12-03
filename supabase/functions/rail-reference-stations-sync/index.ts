import { createClient } from "jsr:@supabase/supabase-js@2";
import { detectRecordTag, duplicateCrsCodes, parseStationRows } from "./parsers.ts";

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

    const allRows = parseStationRows(bodyText, tag);

    diagnostic.totalRecordsInFeed = allRows.length;

    const ccRowsRaw = allRows.filter((r) => r._station_operator === "CC");
    diagnostic.allCcPairs = ccRowsRaw.map((r) => ({ crs_code: r.crs_code, station_name: r.station_name }));

    const dupedCodes = duplicateCrsCodes(ccRowsRaw);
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

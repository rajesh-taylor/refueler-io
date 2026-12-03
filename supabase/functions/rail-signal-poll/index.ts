import { createClient } from "jsr:@supabase/supabase-js@2";

// Legacy-Keys-2 (3 Dec 2026): off the legacy keys. Deployed with verify_jwt = false;
// the caller is checked below instead. pg_cron (via pg_net) sends the secret key
// named "cron" in the apikey header; the DB client uses the "default" secret key.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SECRET_KEYS: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const DB_KEY = SECRET_KEYS["default"];
const CRON_KEY = SECRET_KEYS["cron"];

// Names only, never values: proves which keys the platform hands us.
console.log(`rail-signal-poll boot: secret key names = ${Object.keys(SECRET_KEYS).join(",")}`);
if (!DB_KEY) throw new Error("SUPABASE_SECRET_KEYS has no 'default' entry");

const supabase = createClient(SUPABASE_URL, DB_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Compare SHA-256 digests so length and content don't leak through timing.
async function sameSecret(presented: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(presented)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function getSecret(name: string): Promise<string> {
  const { data, error } = await supabase.rpc("get_decrypted_secret", { secret_name: name });
  if (error || !data) throw new Error(`Could not retrieve secret ${name}: ${error?.message ?? "no value"}`);
  return data as string;
}

function parseIncidentsXml(xml: string) {
  const incidents: Array<Record<string, unknown>> = [];
  const blocks = xml.split("<PtIncident>").slice(1);
  for (const block of blocks) {
    const body = block.split("</PtIncident>")[0];
    const get = (tag: string) => {
      const m = body.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`));
      return m ? m[1].trim() : null;
    };
    const getCdata = (tag: string) => {
      const m = body.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>`));
      return m ? m[1].trim() : null;
    };
    incidents.push({
      incident_number: get("IncidentNumber"),
      planned: get("Planned") === "true",
      start_time: get("com:StartTime"),
      end_time: get("com:EndTime"),
      summary: getCdata("Summary"),
    });
  }
  return incidents;
}

function parseDepartureBoardJson(json: any) {
  const services = Array.isArray(json?.trainServices) ? json.trainServices : [];
  return services.slice(0, 20).map((s: any) => ({
    service_id: s.rid ?? null,
    uid: s.uid ?? null,
    operator: s.operator ?? null,
    std: s.std ?? null,
    etd: s.etd ?? null,
    atd: s.atd ?? null,
    platform: s.platform ?? null,
    is_cancelled: s.isCancelled ?? false,
    cancel_reason: s.cancelReason ?? null,
    origin: s.origin?.[0]?.locationName ?? null,
    destination: s.destination?.[0]?.locationName ?? null,
    destination_crs: s.destination?.[0]?.crs ?? null,
  }));
}

interface FeedConfig {
  feed: string;
  feedKey: string;
  keySecretName: string;
  buildUrl: () => string;
  parse?: (bodyText: string) => { severity: string | null; value_numeric: number | null; label: string | null; details: unknown };
}

// car_park_occupancy removed: Cloud Armor WAF on Google Cloud blocks Supabase egress (confirmed CC-50).
// rail_signal_history removed: table dropped, history has no analytical value at this stage (housekeeping session, Aug 2026).
const FEEDS: FeedConfig[] = [
  {
    feed: "incidents",
    feedKey: "all",
    keySecretName: "RDM_INCIDENTS_CONSUMER_KEY",
    buildUrl: () => "https://api1.raildata.org.uk/1010-knowlegebase-incidents-xml-feed1_0/incidents.xml",
    parse: (bodyText: string) => {
      const incidents = parseIncidentsXml(bodyText);
      const unplanned = incidents.filter((i) => i.planned === false);
      const headline = unplanned[0] ?? incidents[0];
      return {
        severity: incidents.length === 0 ? "none" : unplanned.length > 0 ? "disruption" : "planned",
        value_numeric: incidents.length,
        label: (headline?.summary as string) ?? null,
        details: incidents,
      };
    },
  },
  {
    feed: "departure_board_staff",
    feedKey: "FST",
    keySecretName: "RDM_DEPARTUREBOARD_STAFF_CONSUMER_KEY",
    buildUrl: () => {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const rdmTime = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
      return `https://api1.raildata.org.uk/1010-live-departure-board---staff-version1_0/LDBSVWS/api/20220120/GetDepBoardWithDetails/FST/${rdmTime}`;
    },
    parse: (bodyText: string) => {
      const json = JSON.parse(bodyText);
      const services = parseDepartureBoardJson(json);
      const cancelled = services.filter((s) => s.is_cancelled);
      const next = services[0];
      const label = next
        ? `${next.std ?? "?"} → ${next.destination ?? "?"}, platform ${next.platform ?? "?"}${next.is_cancelled ? " CANCELLED" : ""}`
        : null;
      return {
        severity: services.length === 0 ? "none" : cancelled.length > 0 ? "disruption" : "on_time",
        value_numeric: cancelled.length,
        label,
        details: services,
      };
    },
  },
];

Deno.serve(async (req: Request) => {
  const presented = req.headers.get("apikey") ?? "";
  if (!CRON_KEY || !(await sameSecret(presented, CRON_KEY))) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const results: Record<string, unknown> = {};

  for (const cfg of FEEDS) {
    try {
      const apiKey = await getSecret(cfg.keySecretName);
      const url = cfg.buildUrl();
      const resp = await fetch(url, { headers: { "x-apikey": apiKey } });
      const bodyText = await resp.text();

      let row: Record<string, unknown>;
      if (resp.ok && cfg.parse) {
        try {
          const parsed = cfg.parse(bodyText);
          row = {
            feed: cfg.feed,
            feed_key: cfg.feedKey,
            status: String(resp.status),
            severity: parsed.severity,
            value_numeric: parsed.value_numeric,
            label: parsed.label,
            details: parsed.details,
            source_updated_at: new Date().toISOString(),
          };
        } catch (parseErr) {
          row = {
            feed: cfg.feed,
            feed_key: cfg.feedKey,
            status: String(resp.status),
            severity: "parse_error",
            value_numeric: null,
            label: bodyText.slice(0, 4000),
            details: { parse_error: String(parseErr) },
            source_updated_at: new Date().toISOString(),
          };
        }
      } else {
        row = {
            feed: cfg.feed,
            feed_key: cfg.feedKey,
            status: String(resp.status),
            severity: resp.ok ? null : "error",
            value_numeric: null,
            label: bodyText.slice(0, 4000),
            details: null,
            source_updated_at: new Date().toISOString(),
        };
      }

      const { error: upsertErr } = await supabase
        .from("rail_signal_current")
        .upsert(row, { onConflict: "feed,feed_key" });
      if (upsertErr) throw upsertErr;

      results[cfg.feed] = { ok: resp.ok, httpStatus: resp.status, severity: row.severity, label: row.label };
    } catch (e) {
      results[cfg.feed] = { ok: false, error: String(e) };
    }
  }

  return new Response(JSON.stringify({ polled_at: new Date().toISOString(), results }, null, 2), {
    headers: { "Content-Type": "application/json" },
  });
});

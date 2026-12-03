// rail-signal-poll · feed parsers (moved out of index.ts in Clean-up-Fuzz-1, Dec 2026). Fuzz-tested.

export function parseIncidentsXml(xml: string) {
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

export interface DepartureService {
  service_id: string | null; uid: string | null; operator: string | null;
  std: string | null; etd: string | null; atd: string | null; platform: string | null;
  is_cancelled: boolean; cancel_reason: string | null;
  origin: string | null; destination: string | null; destination_crs: string | null;
}

// deno-lint-ignore no-explicit-any
export function parseDepartureBoardJson(json: any): DepartureService[] {
  const services = Array.isArray(json?.trainServices) ? json.trainServices : [];
  // deno-lint-ignore no-explicit-any
  return services.filter((s: unknown) => !!s && typeof s === "object").slice(0, 20).map((s: any): DepartureService => ({
    service_id: s.rid ?? null,
    uid: s.uid ?? null,
    operator: s.operator ?? null,
    std: s.std ?? null,
    etd: s.etd ?? null,
    atd: s.atd ?? null,
    platform: s.platform ?? null,
    is_cancelled: s?.isCancelled === true,
    cancel_reason: s.cancelReason ?? null,
    origin: s.origin?.[0]?.locationName ?? null,
    destination: s.destination?.[0]?.locationName ?? null,
    destination_crs: s.destination?.[0]?.crs ?? null,
  }));
}


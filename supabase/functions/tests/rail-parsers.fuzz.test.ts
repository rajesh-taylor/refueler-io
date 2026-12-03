import { assert, assertEquals } from "@std/assert";
import { anyJson, fc, opts } from "./_fc.ts";
import { parseDepartureBoardJson, parseIncidentsXml } from "../rail-signal-poll/parsers.ts";
import { duplicateLoadingKeys, findLoadingRecords, mapLoadingRecord, toNumberOrNull, toStringOrNull } from "../rail-reference-loadings-sync/parsers.ts";
import { detectRecordTag, duplicateCrsCodes, flattenLeafTags, parseStationRows, pick } from "../rail-reference-stations-sync/parsers.ts";

const xmlText = fc.string().map((s) => s.replace(/[<>&]/g, ""));
const incident = fc.record({ n: xmlText, planned: fc.boolean(), summary: xmlText, start: xmlText });
const incidentXml = (i: { n: string; planned: boolean; summary: string; start: string }) =>
  `<PtIncident><IncidentNumber>${i.n}</IncidentNumber><Planned>${i.planned}</Planned><com:StartTime>${i.start}</com:StartTime><Summary><![CDATA[${i.summary}]]></Summary></PtIncident>`;

// ── rail-signal-poll ─────────────────────────────────────────────────────
Deno.test("parseIncidentsXml: one row per <PtIncident>, fields round-trip", () => {
  fc.assert(fc.property(fc.array(incident, { maxLength: 15 }), xmlText, (list, junk) => {
    const out = parseIncidentsXml(`<?xml?><Root>${junk}${list.map(incidentXml).join("\n")}</Root>`);
    assertEquals(out.length, list.length);
    out.forEach((o, i) => {
      assertEquals(o.planned, list[i].planned);
      assertEquals(o.summary, list[i].summary.trim());
      assertEquals(o.incident_number, list[i].n.trim());
    });
  }), opts);
});

Deno.test("parseIncidentsXml never throws on arbitrary text", () => {
  fc.assert(fc.property(fc.oneof(fc.string(), fc.string().map((s) => `<PtIncident>${s}`), fc.string().map((s) => `<PtIncident><Summary>${s}`)), (s) => {
    parseIncidentsXml(s);
  }), opts);
});

Deno.test("parseIncidentsXml survives regex-hostile and huge input quickly", () => {
  const big = "<PtIncident><Summary><![CDATA[" + "]".repeat(50_000) + "</PtIncident>".repeat(2000);
  const t = performance.now();
  parseIncidentsXml(big);
  assert(performance.now() - t < 2000);
});

Deno.test("parseDepartureBoardJson: any JSON → at most 20 well-typed services", () => {
  const svc = fc.record({ rid: fc.option(fc.string()), std: fc.option(fc.string()), isCancelled: fc.option(fc.oneof(fc.boolean(), anyJson)),
    origin: fc.option(fc.oneof(fc.array(fc.record({ locationName: fc.string() })), anyJson)),
    destination: fc.option(fc.oneof(fc.array(fc.record({ locationName: fc.string(), crs: fc.string() })), anyJson)) }, { requiredKeys: [] });
  fc.assert(fc.property(fc.oneof(anyJson, fc.record({ trainServices: fc.oneof(fc.array(fc.oneof(svc, anyJson), { maxLength: 40 }), anyJson) })), (j) => {
    const out = parseDepartureBoardJson(j);
    assert(Array.isArray(out) && out.length <= 20);
    for (const s of out) assertEquals(typeof s.is_cancelled, "boolean");
  }), opts);
});

// ── rail-reference-loadings-sync ─────────────────────────────────────────
Deno.test("findLoadingRecords never throws; records are always plain objects", () => {
  fc.assert(fc.property(fc.oneof(fc.string(), anyJson.map((v) => JSON.stringify(v) ?? "null"), fc.jsonValue().map((v) => JSON.stringify({ data: [v, { a: 1 }] }))), (text) => {
    const { records } = findLoadingRecords(text);
    for (const r of records) assert(r && typeof r === "object" && !Array.isArray(r));
    records.map(mapLoadingRecord);
  }), opts);
});

Deno.test("toNumberOrNull / toStringOrNull: finite numbers, plain strings, or null", () => {
  fc.assert(fc.property(anyJson, (v) => {
    const n = toNumberOrNull(v); assert(n === null || Number.isFinite(n));
    const s = toStringOrNull(v); assert(s === null || (typeof s === "string" && s !== "[object Object]"));
  }), opts);
});

Deno.test("duplicateLoadingKeys finds exactly the repeats, and keys with '|' don't collide", () => {
  const k = fc.option(fc.constantFrom("A", "B", "A|B", "|", ""), { nil: null });
  fc.assert(fc.property(fc.array(fc.record({ tiploc_code: k, route_number: k, departure_time: k, day_name: k }), { maxLength: 30 }), (rows) => {
    const expected = rows.length - new Set(rows.map((r) => JSON.stringify([r.tiploc_code, r.route_number, r.departure_time, r.day_name]))).size;
    assertEquals(duplicateLoadingKeys(rows).length, expected);
  }), opts);
  assertEquals(duplicateLoadingKeys([
    { tiploc_code: "A|B", route_number: "C", departure_time: "1", day_name: "Mon" },
    { tiploc_code: "A", route_number: "B|C", departure_time: "1", day_name: "Mon" },
  ]).length, 0);
});

// ── rail-reference-stations-sync ─────────────────────────────────────────
const crs = fc.stringMatching(/^[A-Z]{3}$/);
const station = fc.record({ crs, name: xmlText, op: fc.constantFrom("CC", "cc ", "LE", ""), lat: fc.oneof(fc.double({ min: -90, max: 90, noNaN: true }).map(String), fc.constant("n/a"), fc.constant("")) });
const stationXml = (s: { crs: string; name: string; op: string; lat: string }) =>
  `<Station><CrsCode>${s.crs}</CrsCode><Name>${s.name}</Name><StationOperator>${s.op}</StationOperator><Latitude>${s.lat}</Latitude><Interchange><CrsCode>ZZZ</CrsCode></Interchange></Station>`;

Deno.test("stations: one row per <Station>, first CrsCode wins, coords finite or null", () => {
  fc.assert(fc.property(fc.array(station, { minLength: 2, maxLength: 20 }), (list) => {
    const xml = `<StationList>${list.map(stationXml).join("")}</StationList>`;
    const tag = detectRecordTag(xml);
    assertEquals(tag, "Station");
    const rows = parseStationRows(xml, tag!);
    assertEquals(rows.length, list.length);
    rows.forEach((r, i) => {
      assertEquals(r.crs_code, list[i].crs);
      assert(r.coords_lat === null || Number.isFinite(r.coords_lat));
      assertEquals(r._station_operator, list[i].op.trim().toUpperCase());
    });
    const expectDup = new Set(list.map((s) => s.crs)).size !== list.length;
    assertEquals(duplicateCrsCodes(rows).length > 0, expectDup);
  }), opts);
});

Deno.test("stations: arbitrary text never throws; odd tag names are safe in the block regex", () => {
  fc.assert(fc.property(fc.string(), (s) => {
    const tag = detectRecordTag(s);
    if (tag) parseStationRows(s, tag);
  }), opts);
  const xml = "<a.b>1</a.b><a.b>2</a.b><aXb><CrsCode>BAD</CrsCode></aXb>";
  const tag = detectRecordTag(xml)!;
  for (const r of parseStationRows(xml, tag)) assert(r.crs_code !== "BAD", "'.' in a tag name matched any character");
});

Deno.test("flattenLeafTags / pick: field names like __proto__ are plain keys", () => {
  const flat = flattenLeafTags("<__proto__>x</__proto__><constructor>y</constructor><Name>N</Name>");
  assertEquals(pick(flat, ["Name"]), "N");
  assertEquals(pick(flat, ["__proto__"]), "x");
  assertEquals(pick({}, ["constructor"]), null);
  assertEquals(pick({}, ["toString"]), null);
});

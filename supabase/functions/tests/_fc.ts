import fc from "fast-check";
export { fc };
export const RUNS = Number(Deno.env.get("FC_RUNS") ?? "1000");
export const opts = { numRuns: RUNS };
/** Any JSON-ish value, including odd shapes. */
export const anyJson = fc.oneof(
  fc.jsonValue(),
  fc.constantFrom(null, undefined, NaN, Infinity, -Infinity, -0, "", " ", [], {}, "__proto__", { __proto__: null }),
  fc.object(),
);

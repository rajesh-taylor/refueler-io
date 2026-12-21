import fc from "fast-check";
export { fc };
const whole = (name: string, fallback: number): number => {
  const v = Number(Deno.env.get(name) || fallback);
  if (!Number.isSafeInteger(v) || v < 0) throw new Error(`${name} must be a whole number, 0 or more`);
  return v;
};
// Fixed unless FC_SEED is set. Public CI never sets it: a red run there comes from a code change,
// and no new failing input is published before its fix. Random seeds run on the Mac only.
export const SEED = whole("FC_SEED", 20261221);
export const RUNS = whole("FC_RUNS", 1000);
export const opts = { numRuns: RUNS };
// Global, so a test that passes its own options still gets the seed.
fc.configureGlobal({ seed: SEED });
/** Any JSON-ish value, including odd shapes. */
export const anyJson = fc.oneof(
  fc.jsonValue(),
  fc.constantFrom(null, undefined, NaN, Infinity, -Infinity, -0, "", " ", [], {}, "__proto__", { __proto__: null }),
  fc.object(),
);

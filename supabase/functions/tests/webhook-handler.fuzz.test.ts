import { assert, assertEquals } from "@std/assert";
import { anyJson, fc, opts } from "./_fc.ts";
import { checkNumoPayload, timingSafeEqual, verifySvixSignature } from "../webhook-handler/svix.ts";

const KEY = new Uint8Array(32).map((_, i) => i + 1);
const SECRET = "whsec_" + btoa(String.fromCharCode(...KEY));
const NOW = 1_796_000_000;

async function sign(id: string, ts: string, body: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", KEY, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  return "v1," + btoa(String.fromCharCode(...s));
}

Deno.test("a correctly signed message verifies (round trip, any body)", async () => {
  await fc.assert(fc.asyncProperty(fc.string({ minLength: 1, maxLength: 40 }), fc.string(), fc.integer({ min: -300, max: 300 }),
    async (id, body, skew) => {
      const ts = String(NOW + skew);
      const sig = await sign(id, ts, body);
      const r = await verifySvixSignature({ secret: SECRET, svixId: id, svixTimestamp: ts, svixSignature: `v1,bogus ${sig}`, rawBody: body, nowSeconds: NOW });
      assert(r.ok, r.reason);
    }), { numRuns: 300 });
});

Deno.test("any change to id, timestamp, body or signature fails", async () => {
  await fc.assert(fc.asyncProperty(fc.string({ minLength: 1, maxLength: 20 }), fc.string(), fc.string({ minLength: 1 }), fc.nat(3),
    async (id, body, extra, which) => {
      const ts = String(NOW);
      const sig = await sign(id, ts, body);
      const a = { secret: SECRET, svixId: id, svixTimestamp: ts, svixSignature: sig, rawBody: body, nowSeconds: NOW };
      if (which === 0) a.svixId = id + extra;
      if (which === 1) a.rawBody = body + extra;
      if (which === 2) a.svixSignature = sig.slice(0, 10) + (sig[10] === "A" ? "B" : "A") + sig.slice(11);
      if (which === 3) a.svixTimestamp = ts + "0";
      assert(!(await verifySvixSignature(a)).ok);
    }), { numRuns: 300 });
});

Deno.test("hostile headers never throw and never verify", async () => {
  await fc.assert(fc.asyncProperty(fc.string(), fc.string(), fc.string(), fc.string(), fc.string(),
    async (secret, id, ts, sig, body) => {
      const r = await verifySvixSignature({ secret, svixId: id, svixTimestamp: ts, svixSignature: sig, rawBody: body, nowSeconds: NOW });
      assert(!r.ok);
    }), { numRuns: 500 });
});

Deno.test("timestamps: junk, signs, decimals and stale values are refused", async () => {
  for (const ts of ["", "abc", `${NOW}abc`, `+${NOW}`, `${NOW}.0`, ` ${NOW}`, "1e9", `${NOW - 301}`, `${NOW + 301}`, "99999999999999999999"]) {
    const sig = await sign("id", ts, "{}");
    const r = await verifySvixSignature({ secret: SECRET, svixId: "id", svixTimestamp: ts, svixSignature: sig, rawBody: "{}", nowSeconds: NOW });
    assert(!r.ok, ts);
  }
});

Deno.test("bad secrets fail cleanly instead of throwing", async () => {
  for (const secret of ["whsec_", "whsec_!!!", "whsec_AAAA", "abc", ""]) {
    const r = await verifySvixSignature({ secret, svixId: "i", svixTimestamp: String(NOW), svixSignature: "v1,x", rawBody: "", nowSeconds: NOW });
    assert(!r.ok);
  }
});

Deno.test("timingSafeEqual agrees with ===", () => {
  fc.assert(fc.property(fc.string(), fc.string(), (a, b) => assertEquals(timingSafeEqual(a, b), a === b)), opts);
  fc.assert(fc.property(fc.string(), (a) => assert(timingSafeEqual(a, a))), opts);
});

Deno.test("checkNumoPayload: accepted shapes are well typed", () => {
  const good = { eventId: "e1", eventType: "payment.received", terminalVendor: "numo", amountMsat: 21000, paymentHash: "a".repeat(64), timestamp: "2026-12-03T10:00:00Z" };
  assertEquals(checkNumoPayload(good), null);
  fc.assert(fc.property(fc.oneof(anyJson, fc.record({
    eventId: fc.oneof(fc.string(), anyJson), eventType: fc.oneof(fc.constant("payment.received"), anyJson),
    terminalVendor: fc.oneof(fc.constant("numo"), anyJson), amountMsat: fc.oneof(fc.integer(), fc.double(), fc.string(), anyJson),
    paymentHash: fc.oneof(fc.hexaString({ minLength: 64, maxLength: 64 }), fc.string()), timestamp: fc.oneof(fc.date().map((d) => isNaN(+d) ? "x" : d.toISOString()), fc.string()),
    memo: fc.option(fc.oneof(fc.string(), anyJson)),
  }, { requiredKeys: [] })), (p) => {
    if (checkNumoPayload(p) !== null) return;
    const r = p as Record<string, unknown>;
    assert(Number.isSafeInteger(r.amountMsat) && (r.amountMsat as number) > 0);
    assert(typeof r.eventId === "string" && /^[0-9a-f]{64}$/i.test(r.paymentHash as string));
  }), opts);
  for (const amountMsat of ["21000", 0, -1, 1.5, NaN, 2 ** 60]) assert(checkNumoPayload({ ...good, amountMsat }) !== null, String(amountMsat));
});

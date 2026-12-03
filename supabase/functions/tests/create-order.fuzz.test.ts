import { assert, assertEquals } from "@std/assert";
import { anyJson, fc, opts } from "./_fc.ts";
import {
  commissionPct, fetchBtcGbpRate, gbpToSats, isSaneRate, MAX_ORDER_GBP, parseOrderBody, RATE_MAX_GBP, RATE_MIN_GBP,
} from "../create-order/order-logic.ts";

const uuid = fc.uuid();
const goodAmount = fc.integer({ min: 1, max: MAX_ORDER_GBP * 100 }).map((p) => p / 100);

Deno.test("parseOrderBody never throws, and anything it accepts is in range", () => {
  fc.assert(fc.property(fc.oneof(anyJson, fc.record({
    venue_id: fc.oneof(uuid, fc.string()), item_name: fc.oneof(fc.string(), anyJson),
    amount_gbp: fc.oneof(fc.double(), goodAmount, fc.string(), anyJson), memo: fc.option(fc.string()),
  }, { requiredKeys: [] })), (body) => {
    const r = parseOrderBody(body);
    if (typeof r === "string") return;
    assert(/^[0-9a-f-]{36}$/i.test(r.venue_id));
    assert(Number.isFinite(r.amount_gbp) && r.amount_gbp > 0 && r.amount_gbp <= MAX_ORDER_GBP);
    assert(r.item_name.length > 0 && r.item_name.length <= 200);
  }), opts);
});

Deno.test("parseOrderBody accepts every well-formed order", () => {
  fc.assert(fc.property(uuid, fc.string({ minLength: 1, maxLength: 50 }).filter((s) => s.trim().length > 0), goodAmount,
    (venue_id, item_name, amount_gbp) => {
      const r = parseOrderBody({ venue_id, item_name, amount_gbp });
      assert(typeof r !== "string", String(r));
    }), opts);
});

Deno.test("parseOrderBody rejects the old loopholes", () => {
  const v = "6f1e2c3a-1111-4222-8333-944455566677";
  for (const amount_gbp of ["5", "abc", NaN, Infinity, -1, 0, 1e9, 1.005, true, [5]]) {
    assertEquals(typeof parseOrderBody({ venue_id: v, item_name: "Tea", amount_gbp }), "string", String(amount_gbp));
  }
  assertEquals(typeof parseOrderBody({ venue_id: "1 or 1=1", item_name: "Tea", amount_gbp: 3 }), "string");
});

Deno.test("gbpToSats: positive whole sats, monotonic in amount", () => {
  fc.assert(fc.property(goodAmount, goodAmount, fc.integer({ min: RATE_MIN_GBP, max: RATE_MAX_GBP }), (a, b, rate) => {
    const sa = gbpToSats(a, rate), sb = gbpToSats(b, rate);
    assert(Number.isSafeInteger(sa) && sa > 0);
    if (a <= b) assert(sa <= sb);
  }), opts);
});

Deno.test("isSaneRate / commissionPct only pass sane numbers", () => {
  fc.assert(fc.property(anyJson, fc.double(), (x, d) => {
    for (const v of [x, d]) {
      if (isSaneRate(v)) assert(v >= RATE_MIN_GBP && v <= RATE_MAX_GBP);
      const c = commissionPct(v);
      if (c !== null) assert(Number.isFinite(c) && c >= 0 && c <= 50);
    }
  }), opts);
  assertEquals(commissionPct("15.00"), 15);
  assertEquals(commissionPct(""), null);
  assertEquals(commissionPct(null), null);
});

Deno.test("fetchBtcGbpRate fails closed on any bad answer (no £85k fallback)", async () => {
  await fc.assert(fc.asyncProperty(anyJson, fc.integer({ min: 100, max: 599 }), async (payload, status) => {
    const f = (() => Promise.resolve(new Response(JSON.stringify(payload ?? null), { status }))) as typeof fetch;
    const r = await fetchBtcGbpRate(f);
    assert(r === null || isSaneRate(r));
  }), { numRuns: 300 });
  assertEquals(await fetchBtcGbpRate((() => Promise.reject(new Error("down"))) as typeof fetch), null);
  assertEquals(await fetchBtcGbpRate((() => Promise.resolve(new Response("not json"))) as typeof fetch), null);
  assertEquals(await fetchBtcGbpRate((() => Promise.resolve(Response.json({ bitcoin: { gbp: 85000 } }))) as typeof fetch), 85000);
  assertEquals(await fetchBtcGbpRate((() => Promise.resolve(Response.json({ bitcoin: { gbp: 1 } }))) as typeof fetch), null);
});

import { assert, assertEquals } from "@std/assert";
import { anyJson, fc, opts } from "./_fc.ts";
import { parsePinRequest, PIN_RE, pinColumn } from "../_shared/pin.ts";
import { createRateLimiter } from "../_shared/rate-limit.ts";

Deno.test("parsePinRequest: never throws; accepted PINs are 4–8 digits and a known type", () => {
  fc.assert(fc.property(fc.oneof(anyJson, fc.record({
    pin_type: fc.oneof(fc.constantFrom("staff", "owner", "admin", "", "Staff"), anyJson),
    pin: fc.oneof(fc.stringMatching(/^\d{0,10}$/), fc.string(), fc.integer(), anyJson, fc.string({ minLength: 10000, maxLength: 20000 })),
  }, { requiredKeys: [] })), (b) => {
    const r = parsePinRequest(b);
    if (!r) return;
    assert(PIN_RE.test(r.pin) && r.pin.length <= 8);
    assert(["staff_pin_bcrypt", "owner_pin_bcrypt"].includes(pinColumn(r.pin_type)));
  }), opts);
  assertEquals(parsePinRequest({ pin_type: "staff", pin: "1234" }), { pin_type: "staff", pin: "1234" });
  assertEquals(parsePinRequest({ pin_type: "staff", pin: 1234 }), null);
  assertEquals(parsePinRequest({ pin_type: "staff", pin: "12 34" }), null);
  assertEquals(parsePinRequest({ pin_type: "staff", pin: "١٢٣٤" }), null); // Arabic-Indic digits
  assertEquals(parsePinRequest({ pin_type: "constructor", pin: "1234" }), null);
});

// Model check: the limiter against a simple reference model, random calls and clock steps.
Deno.test("rate limiter matches the model: at most 5 allowed per user per window", () => {
  const WINDOW = 300_000, MAX = 5;
  const op = fc.oneof(
    fc.record({ k: fc.constant("check" as const), user: fc.constantFrom("a", "b", "c"), dt: fc.integer({ min: 0, max: 120_000 }) }),
    fc.record({ k: fc.constant("reset" as const), user: fc.constantFrom("a", "b", "c"), dt: fc.constant(0) }),
  );
  fc.assert(fc.property(fc.array(op, { maxLength: 200, size: "max" }), (ops) => {
    let t = 1_000_000;
    const rl = createRateLimiter(MAX, WINDOW, () => t);
    const model = new Map<string, { n: number; start: number }>();
    for (const o of ops) {
      t += o.dt;
      if (o.k === "reset") { rl.reset(o.user); model.delete(o.user); continue; }
      const e = model.get(o.user);
      let expect: boolean;
      if (!e || t - e.start >= WINDOW) { model.set(o.user, { n: 1, start: t }); expect = true; }
      else if (e.n >= MAX) expect = false;
      else { e.n++; expect = true; }
      assertEquals(rl.check(o.user), expect);
    }
  }), opts);
});

Deno.test("rate limiter: the 6th try inside 5 minutes is refused, allowed again after", () => {
  let t = 0;
  const rl = createRateLimiter(5, 300_000, () => t);
  for (let i = 0; i < 5; i++) assert(rl.check("u"));
  assert(!rl.check("u"));
  t = 299_999; assert(!rl.check("u"));
  t = 300_000; assert(rl.check("u"));
});

Deno.test("rate limiter: a clock going backwards does not lock a user out for ever", () => {
  let t = 10_000_000;
  const rl = createRateLimiter(5, 300_000, () => t);
  for (let i = 0; i < 6; i++) rl.check("u");
  t = 0; assert(rl.check("u"));
});

Deno.test("rate limiter: memory stays bounded under many users", () => {
  let t = 0;
  const rl = createRateLimiter(5, 1000, () => t, 100);
  for (let i = 0; i < 1000; i++) { t += 1; rl.check("u" + i); }
  assert(rl.size() <= 100);
});

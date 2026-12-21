import { assert, assertEquals } from "@std/assert";
import { anyJson, fc, opts } from "./_fc.ts";
await import("../../../src/merchant/merchant-tablet-pure.js");
// deno-lint-ignore no-explicit-any
const MT = (globalThis as any).MT;

const hostile = fc.oneof(fc.string(), fc.constantFrom(
  `<img src=x onerror=alert(1)>`, `"><script>alert(1)</script>`, `');alert(1);//`, `&lt;b&gt;`, ` `, `{{x}}`, `\${x}`));

Deno.test("escHtml output never contains markup characters", () => {
  fc.assert(fc.property(fc.oneof(hostile, anyJson), (v) => {
    const e = MT.escHtml(v);
    assert(!/[<>"']/.test(e));
    assert(!/&(?!amp;|lt;|gt;|quot;|#39;)/.test(e));
  }), opts);
});

Deno.test("order tile: customer text cannot add elements or attributes", () => {
  fc.assert(fc.property(fc.record({ id: fc.oneof(fc.uuid(), hostile), status: fc.oneof(fc.constantFrom("ready", "pending", "in_prep"), hostile),
    identifier: fc.option(hostile), item_name: fc.option(hostile), notes: fc.option(hostile), created_at: fc.oneof(fc.date().map((d) => isNaN(+d) ? "x" : d.toISOString()), hostile) }, { requiredKeys: [] }),
    (order) => {
      const html = MT.orderTileHTML(order, 1_796_000_000_000);
      const tags = html.match(/<[a-z]+/g) ?? [];
      for (const t of tags) assert(["<div", "<span", "<button"].includes(t), t);
      const onclicks = [...html.matchAll(/onclick="(\w+)\('([^']*)'/g)];
      for (const m of onclicks) assert(/^[0-9a-zA-Z-]*$/.test(m[2]));
      // A customer may type "NaN"; only one we made ourselves is a fault.
      const typed = Object.values(order).some((v) => typeof v === "string" && v.includes("NaN"));
      assert(typed || !html.includes("NaN"));
    }), opts);
});

Deno.test("PIN pad buffer: digits only, never longer than 4", () => {
  const key = fc.oneof(fc.constantFrom("0", "1", "9", "del", "clear", "", "12", "a", "٣", undefined, null), fc.string({ maxLength: 3 }));
  fc.assert(fc.property(fc.array(key, { maxLength: 30 }), fc.oneof(fc.string(), anyJson), (keys, start) => {
    let b = MT.pinBufferNext(start, "noop");
    for (const k of keys) {
      b = MT.pinBufferNext(b, k);
      assert(/^\d{0,4}$/.test(b), JSON.stringify(b));
    }
  }), opts);
  assertEquals(MT.pinBufferNext("123", "4"), "1234");
  assertEquals(MT.pinBufferNext("1234", "5"), "1234");
  assertEquals(MT.pinBufferNext("12", "del"), "1");
});

Deno.test("lightning address shape check agrees with the server's rules on simple cases", () => {
  for (const a of ["you@walletofsatoshi.com", "Shop.Name+1@getalby.com"]) assert(MT.isLightningAddressShape(a), a);
  for (const a of ["a@b", "a@localhost", "@x.com", "a@x.com/p", "a@1.2.3.4", "a b@x.com", "a@b@c.com"]) assert(!MT.isLightningAddressShape(a), a);
  fc.assert(fc.property(fc.oneof(fc.string(), anyJson), (v) => { MT.isLightningAddressShape(v); }), opts);
});

Deno.test("minutesAgo / priceText never print NaN", () => {
  fc.assert(fc.property(fc.oneof(fc.string(), anyJson, fc.date().map((d) => isNaN(+d) ? null : d.toISOString())), (v) => {
    assert(!MT.minutesAgo(v, 1_796_000_000_000).includes("NaN"));
    assert(!MT.priceText(v).includes("NaN"));
  }), opts);
});

Deno.test("groupByCategory: categories like __proto__ are kept as data", () => {
  const g = MT.groupByCategory([{ category: "__proto__", name: "a" }, { category: "constructor", name: "b" }, { name: "c" }, null]);
  assertEquals([...g.keys()].sort(), ["Uncategorised", "__proto__", "constructor"]);
  fc.assert(fc.property(fc.array(fc.oneof(fc.record({ category: fc.oneof(fc.string(), anyJson) }), anyJson)), (items) => {
    const total = [...MT.groupByCategory(items).values()].reduce((n: number, l: unknown[]) => n + l.length, 0);
    assertEquals(total, items.length);
  }), opts);
});

Deno.test("safeHttpsUrl only passes https", () => {
  fc.assert(fc.property(fc.oneof(fc.webUrl(), fc.string(), anyJson, fc.constantFrom("javascript:alert(1)", "data:text/html,x", "http://x.com")), (v) => {
    const u = MT.safeHttpsUrl(v);
    assert(u === null || u.startsWith("https://"));
  }), opts);
});

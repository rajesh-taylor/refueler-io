import { assert, assertEquals, assertThrows } from "@std/assert";
import { anyJson, fc, opts } from "./_fc.ts";
import { checkInvoiceResponse, checkPayMeta, checkPayMetaShape, isPublicDomain, lnurlpUrl, parseLightningAddress } from "../_shared/lnurl.ts";

const tryOr = <T>(f: () => T): T | Error => { try { return f(); } catch (e) { return e as Error; } };

Deno.test("parseLightningAddress: never throws a non-Error; accepted addresses build a safe https URL", () => {
  fc.assert(fc.property(fc.oneof(fc.string(), fc.emailAddress(), fc.webUrl(), fc.domain().map((d) => `a@${d}`)), (s) => {
    const r = tryOr(() => parseLightningAddress(s));
    if (r instanceof Error) return;
    const url = new URL(lnurlpUrl(s));
    assertEquals(url.protocol, "https:");
    assertEquals(url.hostname, r.domain);
    assertEquals(url.pathname, `/.well-known/lnurlp/${r.user}`);
    assertEquals(url.search, "");
    assertEquals(url.port, "");
  }), opts);
});

Deno.test("parseLightningAddress accepts normal addresses", () => {
  fc.assert(fc.property(fc.stringMatching(/^[a-z0-9._+-]{1,30}$/), fc.domain(), (u, d) => {
    if (!/^[a-z]{2,}$/.test(d.split(".").pop()!) || ["test", "local", "localhost", "internal", "invalid"].includes(d.split(".").pop()!)) return;
    assertEquals(parseLightningAddress(` ${u.toUpperCase()}@${d} `).address, `${u}@${d}`);
  }), opts);
});

Deno.test("parseLightningAddress refuses internal targets (SSRF)", () => {
  for (const a of ["a@localhost", "a@127.0.0.1", "a@169.254.169.254", "a@[::1]", "a@host:8080.com",
    "a@evil.com/x", "a@evil.com?x", "a@evil.com#x", "a/../b@evil.com", "a@b@c.com", "a@db.internal", "a@x.local", "@x.com", "a@"]) {
    assertThrows(() => parseLightningAddress(a), Error, undefined, a);
  }
  assert(!isPublicDomain("1.2.3.4"));
});

Deno.test("checkPayMeta: anything accepted has an https callback and the amount inside the limits", () => {
  const meta = fc.oneof(anyJson, fc.record({
    status: fc.option(fc.constantFrom("OK", "ERROR")),
    callback: fc.oneof(fc.webUrl(), fc.string(), fc.constant("http://x.com/cb"), fc.constant("javascript:alert(1)")),
    minSendable: fc.oneof(fc.integer({ min: -5, max: 1e9 }), fc.double(), fc.string(), anyJson),
    maxSendable: fc.oneof(fc.integer({ min: -5, max: 1e12 }), fc.double(), fc.string(), anyJson),
  }, { requiredKeys: [] }));
  fc.assert(fc.property(meta, fc.integer({ min: 0, max: 2e12 }), (m, msat) => {
    const r = tryOr(() => checkPayMeta(m, msat));
    if (r instanceof Error) return;
    const mm = m as Record<string, number>;
    assertEquals(r.protocol, "https:");
    assert(msat >= mm.minSendable && msat <= mm.maxSendable);
    assert(mm.minSendable >= 1);
  }), opts);
});

Deno.test("checkPayMeta: min/max edges are inclusive", () => {
  const m = { callback: "https://p.example.com/cb", minSendable: 1000, maxSendable: 5000 };
  assertEquals(checkPayMeta(m, 1000).href, m.callback);
  assertEquals(checkPayMeta(m, 5000).href, m.callback);
  assertThrows(() => checkPayMeta(m, 999));
  assertThrows(() => checkPayMeta(m, 5001));
  assertThrows(() => checkPayMetaShape({ ...m, minSendable: 6000 }));
  assertThrows(() => checkPayMetaShape({ ...m, minSendable: "1000" }));
  assertThrows(() => checkPayMetaShape({ ...m, minSendable: undefined }));
});

Deno.test("checkInvoiceResponse only returns BOLT11-looking strings", () => {
  fc.assert(fc.property(fc.oneof(anyJson, fc.record({ pr: fc.oneof(fc.string(), anyJson), status: fc.option(fc.string()) })), (d) => {
    const r = tryOr(() => checkInvoiceResponse(d));
    if (!(r instanceof Error)) assert(/^ln(bc|tb|bcrt)[0-9a-z]+$/i.test(r));
  }), opts);
  assertEquals(checkInvoiceResponse({ pr: "lnbc10u1pabc" }), "lnbc10u1pabc");
  assertThrows(() => checkInvoiceResponse({ status: "ERROR", reason: "x", pr: "lnbc1" }));
});

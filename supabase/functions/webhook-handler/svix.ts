// webhook-handler · Svix-style signature check and payload shape (Clean-up-Fuzz-1, Dec 2026).
// Pure functions, fuzz-tested in supabase/functions/tests/webhook-handler.fuzz.test.ts.

export const WHSEC_PREFIX = "whsec_";
export const TIMESTAMP_TOLERANCE_SECONDS = 300;
export const MAX_SIGNATURE_HEADER = 2048;

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifySvixSignature(args: {
  secret: string;
  svixId: string;
  svixTimestamp: string;
  svixSignature: string;
  rawBody: string;
  nowSeconds?: number;
}): Promise<{ ok: boolean; reason?: string }> {
  const { secret, svixId, svixTimestamp, svixSignature, rawBody } = args;
  const nowSeconds = args.nowSeconds ?? Math.floor(Date.now() / 1000);

  // Digits only: parseInt("123abc") would accept trailing junk.
  if (!/^\d{1,12}$/.test(svixTimestamp)) return { ok: false, reason: "svix-timestamp is not a number" };
  const tsSeconds = Number(svixTimestamp);
  if (Math.abs(nowSeconds - tsSeconds) > TIMESTAMP_TOLERANCE_SECONDS) {
    return { ok: false, reason: "Timestamp out of tolerance" };
  }
  if (!svixId || svixId.length > 256) return { ok: false, reason: "Bad svix-id" };
  if (svixSignature.length > MAX_SIGNATURE_HEADER) return { ok: false, reason: "Signature header too long" };

  if (!secret.startsWith(WHSEC_PREFIX)) return { ok: false, reason: "Secret does not start with whsec_" };
  const keyBytes = b64ToBytes(secret.slice(WHSEC_PREFIX.length));
  if (!keyBytes || keyBytes.length < 16) return { ok: false, reason: "Secret is not valid base64 of 16+ bytes" };

  const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = new TextEncoder().encode(`${svixId}.${svixTimestamp}.${rawBody}`);
  const sigBytes = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, signed));
  const expectedSig = `v1,${btoa(String.fromCharCode(...sigBytes))}`;

  const candidates = svixSignature.split(" ").map((s) => s.trim()).filter(Boolean);
  for (const candidate of candidates) {
    if (timingSafeEqual(candidate, expectedSig)) return { ok: true };
  }
  return { ok: false, reason: "No matching signature candidate" };
}

/** Returns null if the parsed body has the Numo payment.received shape, else a reason. */
export function checkNumoPayload(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "Body must be a JSON object";
  const r = raw as Record<string, unknown>;
  if (typeof r.eventId !== "string" || !r.eventId || r.eventId.length > 128) return "eventId must be a short string";
  if (r.eventType !== "payment.received") return "eventType must be payment.received";
  if (r.terminalVendor !== "numo") return "Unexpected terminalVendor";
  if (typeof r.amountMsat !== "number" || !Number.isSafeInteger(r.amountMsat) || r.amountMsat <= 0)
    return "amountMsat must be a positive integer";
  if (typeof r.paymentHash !== "string" || !/^[0-9a-f]{64}$/i.test(r.paymentHash)) return "paymentHash must be 64 hex characters";
  for (const k of ["memo", "merchantId", "venueId", "orderId"]) {
    if (r[k] !== undefined && r[k] !== null && (typeof r[k] !== "string" || (r[k] as string).length > 256))
      return `${k} must be a short string`;
  }
  if (typeof r.timestamp !== "string" || Number.isNaN(Date.parse(r.timestamp))) return "timestamp must be ISO-8601";
  return null;
}

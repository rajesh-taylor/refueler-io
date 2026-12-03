/**
 * Supabase Edge Function: webhook-handler (Numo terminal adapter)
 *
 * Receives payment.received events from Numo Android terminals,
 * verifies the Svix-compatible HMAC-SHA256 signature, normalises
 * the payload to the canonical TerminalPaymentEvent shape, and
 * upserts into merchant_orders.
 *
 * Deploy:
 *   supabase functions deploy webhook-handler --no-verify-jwt
 *
 * Env vars required (set in Supabase dashboard → Edge Functions → Secrets):
 *   NUMO_WEBHOOK_SECRET   whsec_-prefixed HMAC secret, e.g. whsec_abc123==
 *   SUPABASE_URL          injected automatically
 *   SUPABASE_SERVICE_ROLE_KEY  injected automatically
 *
 * Contract: TERMINAL-ADAPTER-SPEC.md
 * Spec:     terminals/numo/numo-hardening-spec-CC53.md — Gap 3
 * CC-55
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Legacy-Keys-2 (Dec 2026): new API keys. The legacy env names are a fallback only
// until the legacy keys are switched off (14 Dec 2026), then go in step 8.
const SECRET_KEYS: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const PUBLISHABLE_KEYS: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");

// ── Constants ────────────────────────────────────────────────────────────────

const WHSEC_PREFIX = "whsec_";
const TIMESTAMP_TOLERANCE_SECONDS = 300; // 5 minutes — matches blink-webhook
const TERMINAL_VENDOR = "numo";

// ── Types ────────────────────────────────────────────────────────────────────

/** Raw payload shape sent by PaymentWebhookDispatcher.kt */
interface NumoRawPayload {
  eventId: string;
  eventType: "payment.received";
  terminalVendor: "numo";
  amountMsat: number;
  paymentHash: string;
  memo?: string;
  merchantId?: string;
  venueId?: string;
  orderId?: string;
  timestamp: string; // ISO-8601
}

/** Canonical shape per TERMINAL-ADAPTER-SPEC.md */
interface TerminalPaymentEvent {
  eventId: string;
  terminalVendor: "numo";
  amountMsat: number;
  paymentHash: string;
  memo: string | null;
  merchantId: string | null;
  venueId: string | null;
  orderId: string | null;
  receivedAt: string;
  rawPayload: NumoRawPayload;
}

// ── Entry point ───────────────────────────────────────────────────────────────

Deno.serve(async (req: Request): Promise<Response> => {
  // Only POST
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  // Read raw body — must be read before any other consumption for HMAC
  const rawBody = await req.text();

  // ── Signature verification ────────────────────────────────────────────────
  const secret = Deno.env.get("NUMO_WEBHOOK_SECRET");
  if (!secret) {
    console.error("NUMO_WEBHOOK_SECRET not configured");
    return json({ error: "Server misconfiguration" }, 500);
  }

  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");

  if (!svixId || !svixTimestamp || !svixSignature) {
    console.warn("Missing Svix headers");
    return json({ error: "Missing signature headers" }, 401);
  }

  const verifyResult = await verifySvixSignature({
    secret,
    svixId,
    svixTimestamp,
    svixSignature,
    rawBody,
  });

  if (!verifyResult.ok) {
    console.warn("Signature verification failed:", verifyResult.reason);
    return json({ error: "Unauthorized" }, 401);
  }

  // ── Parse payload ─────────────────────────────────────────────────────────
  let raw: NumoRawPayload;
  try {
    raw = JSON.parse(rawBody) as NumoRawPayload;
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (!raw.eventId || !raw.amountMsat || !raw.paymentHash) {
    return json({ error: "Missing required fields: eventId, amountMsat, paymentHash" }, 400);
  }

  if (raw.terminalVendor !== TERMINAL_VENDOR) {
    return json({ error: `Unexpected terminalVendor: ${raw.terminalVendor}` }, 400);
  }

  // ── Normalise → TerminalPaymentEvent ─────────────────────────────────────
  const event: TerminalPaymentEvent = normalise(raw);

  // ── Upsert into merchant_orders ───────────────────────────────────────────
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    SECRET_KEYS["default"] ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // Idempotency: upsert on eventId — if already processed, succeed silently
  const { error: upsertError } = await supabase
    .from("merchant_orders")
    .upsert(
      {
        event_id: event.eventId,
        terminal_vendor: event.terminalVendor,
        amount_msat: event.amountMsat,
        payment_hash: event.paymentHash,
        memo: event.memo,
        merchant_id: event.merchantId,
        venue_id: event.venueId,
        order_id: event.orderId,
        received_at: event.receivedAt,
        raw_payload: event.rawPayload,
        payment_status: "paid",
      },
      { onConflict: "event_id", ignoreDuplicates: true },
    );

  if (upsertError) {
    console.error("merchant_orders upsert failed:", upsertError);
    return json({ error: "Database error" }, 500);
  }

  console.log(`payment.received processed: eventId=${event.eventId} amountMsat=${event.amountMsat}`);
  return json({ received: true, eventId: event.eventId }, 200);
});

// ── verifySvixSignature ───────────────────────────────────────────────────────

async function verifySvixSignature({
  secret,
  svixId,
  svixTimestamp,
  svixSignature,
  rawBody,
}: {
  secret: string;
  svixId: string;
  svixTimestamp: string;
  svixSignature: string;
  rawBody: string;
}): Promise<{ ok: boolean; reason?: string }> {

  const tsSeconds = parseInt(svixTimestamp, 10);
  if (isNaN(tsSeconds)) {
    return { ok: false, reason: "svix-timestamp is not a number" };
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > TIMESTAMP_TOLERANCE_SECONDS) {
    return {
      ok: false,
      reason: `Timestamp out of tolerance: diff=${Math.abs(nowSeconds - tsSeconds)}s`,
    };
  }

  if (!secret.startsWith(WHSEC_PREFIX)) {
    return { ok: false, reason: "Secret does not start with whsec_" };
  }
  const base64Key = secret.slice(WHSEC_PREFIX.length);
  const keyBytes = Uint8Array.from(atob(base64Key), (c) => c.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const signedBytes = new TextEncoder().encode(signedContent);
  const sigBytes = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, signedBytes));
  const expectedB64 = btoa(String.fromCharCode(...sigBytes));
  const expectedSig = `v1,${expectedB64}`;

  const candidates = svixSignature.split(" ").map((s) => s.trim()).filter(Boolean);
  for (const candidate of candidates) {
    if (timingSafeEqual(candidate, expectedSig)) {
      return { ok: true };
    }
  }

  return { ok: false, reason: "No matching signature candidate" };
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function normalise(raw: NumoRawPayload): TerminalPaymentEvent {
  return {
    eventId: raw.eventId,
    terminalVendor: "numo",
    amountMsat: raw.amountMsat,
    paymentHash: raw.paymentHash,
    memo: raw.memo ?? null,
    merchantId: raw.merchantId ?? null,
    venueId: raw.venueId ?? null,
    orderId: raw.orderId ?? null,
    receivedAt: raw.timestamp ?? new Date().toISOString(),
    rawPayload: raw,
  };
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

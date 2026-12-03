/**
 * RETIRED 3 Dec 2026 (Clean-up-Fuzz-1): deleted from the Supabase project. No Numo/Relay
 * tablets are in the field, NUMO_WEBHOOK_SECRET was never set, and none of the columns it
 * writes (event_id, terminal_vendor, amount_msat, ...) exist in merchant_orders. Rebuild
 * against the real tables when Relay ships; svix.ts (signature check) is fuzz-tested.
 *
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
import { checkNumoPayload, verifySvixSignature } from "./svix.ts";

// Legacy-Keys-2 (Dec 2026): new API keys. The legacy env names are a fallback only
// until the legacy keys are switched off (14 Dec 2026), then go in step 8.
const SECRET_KEYS: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const PUBLISHABLE_KEYS: Record<string, string> = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");

// ── Constants ────────────────────────────────────────────────────────────────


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

  const problem = checkNumoPayload(raw);
  if (problem) return json({ error: problem }, 400);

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

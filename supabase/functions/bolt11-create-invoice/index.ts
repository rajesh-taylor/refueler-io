// =============================================================
// Refueler · bolt11-create-invoice — CC-11
// Payment provider: Blink GraphQL API (replaces ZBD permanently)
// =============================================================
// Creates a BOLT11 invoice via Blink lnInvoiceCreate mutation,
// encrypts the paymentRequest with AES-GCM (bolt11_encryption_key),
// stores the encrypted string in merchant_orders.bolt11_invoice,
// and returns the raw paymentRequest to the caller.
//
// Env vars required (Supabase Edge Function Secrets):
//   BLINK_API_KEY
//   BLINK_GRAPHQL_URL          https://api.blink.sv/graphql
//   BLINK_SANDBOX_GRAPHQL_URL  https://api.staging.blink.sv/graphql
//   BOLT11_ENCRYPTION_KEY      hex-encoded 32-byte AES key (Vault)
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
// =============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// ─── Crypto helpers ──────────────────────────────────────────

async function getKey(hexKey: string): Promise<CryptoKey> {
  const raw = new Uint8Array(hexKey.match(/.{1,2}/g)!.map(b => parseInt(b, 16)))
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt'])
}

async function encrypt_bolt11(plaintext: string, hexKey: string): Promise<string> {
  const key = await getKey(hexKey)
  const iv  = crypto.getRandomValues(new Uint8Array(12))
  const enc = new TextEncoder()
  const ct  = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext))
  // Pack as iv_hex:ciphertext_hex
  const toHex = (buf: ArrayBuffer) =>
    Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
  return `${toHex(iv.buffer)}:${toHex(ct)}`
}

// ─── Blink GraphQL ───────────────────────────────────────────

const LN_INVOICE_CREATE = `
  mutation lnInvoiceCreate($input: LnInvoiceCreateInput!) {
    lnInvoiceCreate(input: $input) {
      invoice {
        paymentRequest
        paymentHash
        satoshis
        expiresAt
      }
      errors {
        message
        code
        path
      }
    }
  }
`

interface BlinkInvoiceResult {
  data?: {
    lnInvoiceCreate: {
      invoice?: {
        paymentRequest: string
        paymentHash: string
        satoshis: number
        expiresAt: string
      }
      errors: Array<{ message: string; code: string; path: string[] }>
    }
  }
  errors?: Array<{ message: string }>
}

// ─── Main handler ────────────────────────────────────────────

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 })
  }

  const blinkApiKey     = Deno.env.get('BLINK_API_KEY')
  const blinkUrl        = Deno.env.get('BLINK_GRAPHQL_URL') ?? 'https://api.blink.sv/graphql'
  const blinkSandboxUrl = Deno.env.get('BLINK_SANDBOX_GRAPHQL_URL') ?? 'https://api.staging.blink.sv/graphql'
  const encKey          = Deno.env.get('BOLT11_ENCRYPTION_KEY')
  const supaUrl         = Deno.env.get('SUPABASE_URL')
  const supaKey         = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

  if (!blinkApiKey || !encKey || !supaUrl || !supaKey) {
    return new Response(
      JSON.stringify({ error: 'Missing required env vars' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  }

  let body: { order_id: string; amount_sats: number; memo?: string; sandbox?: boolean }
  try {
    body = await req.json()
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), { status: 400 })
  }

  const { order_id, amount_sats, memo, sandbox = false } = body

  if (!order_id || !amount_sats || amount_sats < 1) {
    return new Response(
      JSON.stringify({ error: 'order_id and amount_sats (>= 1) are required' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    )
  }

  const graphqlUrl = sandbox ? blinkSandboxUrl : blinkUrl

  // ── 1. Create invoice via Blink ──
  const blinkRes = await fetch(graphqlUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-KEY': blinkApiKey,
    },
    body: JSON.stringify({
      query: LN_INVOICE_CREATE,
      variables: {
        input: {
          amount: amount_sats,
          memo: memo ?? `Refueler order ${order_id}`,
        },
      },
    }),
  })

  if (!blinkRes.ok) {
    const txt = await blinkRes.text()
    console.error(`[bolt11-create-invoice] Blink HTTP error ${blinkRes.status}: ${txt}`)
    return new Response(
      JSON.stringify({ error: `Blink API error: ${blinkRes.status}` }),
      { status: 502, headers: { 'Content-Type': 'application/json' } }
    )
  }

  const blinkData: BlinkInvoiceResult = await blinkRes.json()

  // Surface GraphQL-level errors
  const gqlErrors = blinkData.data?.lnInvoiceCreate?.errors
  if (gqlErrors?.length) {
    console.error('[bolt11-create-invoice] Blink GraphQL errors:', JSON.stringify(gqlErrors))
    return new Response(
      JSON.stringify({ error: 'Blink GraphQL error', detail: gqlErrors }),
      { status: 422, headers: { 'Content-Type': 'application/json' } }
    )
  }

  const invoice = blinkData.data?.lnInvoiceCreate?.invoice
  if (!invoice?.paymentRequest) {
    console.error('[bolt11-create-invoice] No paymentRequest in Blink response:', JSON.stringify(blinkData))
    return new Response(
      JSON.stringify({ error: 'No paymentRequest returned from Blink' }),
      { status: 502, headers: { 'Content-Type': 'application/json' } }
    )
  }

  // ── 2. Encrypt and store ──
  const encrypted = await encrypt_bolt11(invoice.paymentRequest, encKey)

  const supabase = createClient(supaUrl, supaKey)
  const { error: upsertErr } = await supabase
    .from('merchant_orders')
    .update({
      bolt11_invoice: encrypted,
      bolt11_payment_hash: invoice.paymentHash,
      bolt11_expires_at: invoice.expiresAt,
      payment_status: 'awaiting_payment',
    })
    .eq('id', order_id)

  if (upsertErr) {
    console.error('[bolt11-create-invoice] Supabase update error:', upsertErr)
    return new Response(
      JSON.stringify({ error: 'Failed to store invoice', detail: upsertErr }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  }

  console.log(`[bolt11-create-invoice] Invoice created for order ${order_id} · ${amount_sats} sats · hash ${invoice.paymentHash}`)

  return new Response(
    JSON.stringify({
      payment_request: invoice.paymentRequest,
      payment_hash: invoice.paymentHash,
      expires_at: invoice.expiresAt,
      satoshis: invoice.satoshis,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  )
})

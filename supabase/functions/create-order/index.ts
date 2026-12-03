// Refueler · create-order — CC-97 v11 (Clean-up-Fuzz-1: per-venue commission, live price only, invoice not stored)
// G-1: Invoice created via LNURL-pay against merchant's lightning_address.
// Refueler's Blink account is NOT in the payment path — sats go direct to merchant.
// Our Blink float is used only for sats reward payouts (LNURL-withdraw, ADR-MS-11).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { commissionPct as toCommissionPct, fetchBtcGbpRate, gbpToSats, parseOrderBody } from './order-logic.ts'
import { checkInvoiceResponse, checkPayMeta, lnurlpUrl } from '../_shared/lnurl.ts'

// Legacy-Keys-2 (Dec 2026): new API keys. The legacy env names are a fallback only
// until the legacy keys are switched off (14 Dec 2026), then go in step 8.
const SECRET_KEYS: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
const PUBLISHABLE_KEYS: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}')

// ── LNURL-pay: resolve a Lightning address to a BOLT11 invoice ───────────────
// Step 1: GET https://[domain]/.well-known/lnurlp/[user]  → { callback, minSendable, maxSendable, ... }
// Step 2: GET [callback]?amount=[millisats]               → { pr, ... }
// Input checks live in order-logic.ts (fuzz-tested).
const LNURL_TIMEOUT_MS = 5000

async function resolveLightningAddress(lightningAddress: string, amountSats: number): Promise<string> {
  const metaUrl = lnurlpUrl(lightningAddress)
  const metaRes = await fetch(metaUrl, { signal: AbortSignal.timeout(LNURL_TIMEOUT_MS) })
  if (!metaRes.ok) throw new Error(`LNURL metadata fetch failed: HTTP ${metaRes.status} for ${metaUrl}`)
  const millisats = amountSats * 1000
  const callbackUrl = checkPayMeta(await metaRes.json(), millisats)
  callbackUrl.searchParams.set('amount', String(millisats))
  const invoiceRes = await fetch(callbackUrl.toString(), { signal: AbortSignal.timeout(LNURL_TIMEOUT_MS) })
  if (!invoiceRes.ok) throw new Error(`LNURL callback failed: HTTP ${invoiceRes.status}`)
  return checkInvoiceResponse(await invoiceRes.json())
}

// Clean-up-Fuzz-1 (Dec 2026): the BOLT11 is no longer stored anywhere. Nothing read it:
// the app takes it from this function's reply. Only the expiry is kept.

// ── Main handler ─────────────────────────────────────────────────────────────
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST')
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 })

  const supaUrl  = Deno.env.get('SUPABASE_URL')
  const supaKey  = SECRET_KEYS['default'] ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey  = PUBLISHABLE_KEYS['default'] ?? Deno.env.get('SUPABASE_ANON_KEY')

  const missing = Object.entries({ SUPABASE_URL: supaUrl, secret_key: supaKey, publishable_key: anonKey })
    .filter(([, v]) => !v).map(([k]) => k)
  if (missing.length) {
    console.error('[create-order] Missing env vars:', missing)
    return new Response(JSON.stringify({ error: 'Server misconfiguration', missing }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }

  // Authenticate consumer
  const jwt = (req.headers.get('Authorization') ?? '').replace('Bearer ', '').trim()
  const anonClient = createClient(supaUrl!, anonKey!, { global: { headers: { Authorization: `Bearer ${jwt}` } } })
  const { data: { user }, error: userErr } = await anonClient.auth.getUser()
  if (userErr || !user)
    return new Response(JSON.stringify({ error: 'Unauthorised' }), { status: 401, headers: { 'Content-Type': 'application/json' } })

  let raw: unknown
  try { raw = await req.json() }
  catch { return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400, headers: { 'Content-Type': 'application/json' } }) }

  const body = parseOrderBody(raw)
  if (typeof body === 'string')
    return new Response(JSON.stringify({ error: body }), { status: 400, headers: { 'Content-Type': 'application/json' } })
  const { venue_id, item_name, amount_gbp } = body

  const supabase = createClient(supaUrl!, supaKey!)

  // Fetch venue — must be active and have a lightning_address
  const { data: venue, error: venueErr } = await supabase
    .from('venue_partners')
    .select('id, name, active, lightning_address, commission_pct')
    .eq('id', venue_id)
    .single()

  if (venueErr || !venue)
    return new Response(JSON.stringify({ error: 'Venue not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  if (!venue.active)
    return new Response(JSON.stringify({ error: 'Venue not accepting orders' }), { status: 409, headers: { 'Content-Type': 'application/json' } })
  if (!venue.lightning_address)
    return new Response(JSON.stringify({ error: 'Venue has no Lightning address configured' }), { status: 409, headers: { 'Content-Type': 'application/json' } })

  // Commission is per venue (venue_partners.commission_pct); no valid value = no order.
  const commissionPct = toCommissionPct(venue.commission_pct)
  if (commissionPct === null) {
    console.error(`[create-order] venue ${venue_id} has no valid commission_pct`)
    return new Response(JSON.stringify({ error: 'Venue commission not configured' }), { status: 409, headers: { 'Content-Type': 'application/json' } })
  }

  // Live price only: no stale fallback. No price = no order.
  const btcRate = await fetchBtcGbpRate()
  if (btcRate === null)
    return new Response(JSON.stringify({ error: 'BTC price unavailable, try again in a minute' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
  const commissionGbp  = parseFloat((amount_gbp * commissionPct / 100).toFixed(2))
  const amountSats     = gbpToSats(amount_gbp, btcRate)
  const commissionSats = gbpToSats(commissionGbp, btcRate)
  const expiresAt      = new Date(Date.now() + 10 * 60 * 1000).toISOString()

  console.log(`[create-order] v11 user=${user.id} | ${item_name} | GBP${amount_gbp} | ${amountSats} sats | ${venue.lightning_address} | GBP${btcRate}/BTC`)

  // Insert orders row
  const { data: order, error: orderErr } = await supabase.from('orders').insert({
    user_id: user.id, venue_id, partner: venue.name, item_name,
    order_value_gbp: amount_gbp, commission_pct: commissionPct,
    commission_gbp: commissionGbp, commission_sats: commissionSats,
    sats_rate: btcRate, reward_type: 'sats', payment_processor: 'lnurl',
    status: 'pending', payment_status: 'unpaid',
  }).select('id').single()

  if (orderErr || !order) {
    console.error('[create-order] orders insert:', orderErr)
    return new Response(JSON.stringify({ error: 'Failed to create order', detail: orderErr?.message }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }

  // Insert merchant_orders row
  const { data: mo, error: moErr } = await supabase.from('merchant_orders').insert({
    order_id: order.id, venue_id,
    status: 'awaiting_payment', payment_status: 'awaiting_payment',
    item_summary: item_name, sats_amount: amountSats, amount_gbp,
  }).select('id').single()

  if (moErr || !mo) {
    console.error('[create-order] merchant_orders insert:', moErr)
    await supabase.from('orders').delete().eq('id', order.id)
    return new Response(JSON.stringify({ error: 'Failed to create merchant order', detail: moErr?.message }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }

  // Resolve BOLT11 invoice via LNURL-pay against merchant's Lightning address
  let paymentRequest: string
  try {
    paymentRequest = await resolveLightningAddress(venue.lightning_address, amountSats)
    console.log(`[create-order] v11 LNURL-pay resolved for ${venue.lightning_address} — ${amountSats} sats`)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[create-order] v11 LNURL-pay failed:', msg)
    await supabase.from('merchant_orders').delete().eq('id', mo.id)
    await supabase.from('orders').delete().eq('id', order.id)
    return new Response(JSON.stringify({ error: 'Lightning invoice creation failed', detail: msg }), { status: 502, headers: { 'Content-Type': 'application/json' } })
  }

  // Store the expiry only (the invoice itself is not kept)
  await supabase.from('merchant_orders').update({
    bolt11_payment_hash: null,
    bolt11_expires_at:   expiresAt,
  }).eq('id', mo.id)
  await supabase.from('orders').update({
    invoice_expires_at: expiresAt,
    payment_ref:        null,
  }).eq('id', order.id)

  console.log(`[create-order] v11 done order=${order.id} mo=${mo.id} sats=${amountSats} merchant=${venue.lightning_address}`)

  return new Response(JSON.stringify({
    order_id:          order.id,
    merchant_order_id: mo.id,
    payment_request:   paymentRequest,
    payment_hash:      null,
    expires_at:        expiresAt,
    satoshis:          amountSats,
    amount_gbp,
    rate_gbp_per_btc:  btcRate,
    merchant_address:  venue.lightning_address,
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })
})

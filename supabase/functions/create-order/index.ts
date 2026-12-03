// Refueler · create-order — CC-97 v10
// G-1: Invoice created via LNURL-pay against merchant's lightning_address.
// Refueler's Blink account is NOT in the payment path — sats go direct to merchant.
// Our Blink float is used only for sats reward payouts (LNURL-withdraw, ADR-MS-11).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Legacy-Keys-2 (Dec 2026): new API keys. The legacy env names are a fallback only
// until the legacy keys are switched off (14 Dec 2026), then go in step 8.
const SECRET_KEYS: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
const PUBLISHABLE_KEYS: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}')

// ── LNURL-pay: resolve a Lightning address to a BOLT11 invoice ───────────────
// Step 1: GET https://[domain]/.well-known/lnurlp/[user]  → { callback, minSendable, maxSendable, ... }
// Step 2: GET [callback]?amount=[millisats]               → { pr, ... }
// Standard internet protocol — works with any Lightning address provider.

async function resolveLightningAddress(
  lightningAddress: string,
  amountSats: number
): Promise<string> {
  const [user, domain] = lightningAddress.split('@')
  if (!user || !domain) throw new Error(`Invalid lightning address: ${lightningAddress}`)

  // Step 1: fetch LNURL-pay metadata
  const metaUrl = `https://${domain}/.well-known/lnurlp/${user}`
  const metaRes = await fetch(metaUrl)
  if (!metaRes.ok) throw new Error(`LNURL metadata fetch failed: HTTP ${metaRes.status} for ${metaUrl}`)
  const meta = await metaRes.json()
  if (meta.status === 'ERROR') throw new Error(`LNURL error: ${meta.reason}`)
  if (!meta.callback) throw new Error(`No callback in LNURL response from ${domain}`)

  const millisats = amountSats * 1000
  if (meta.minSendable && millisats < meta.minSendable)
    throw new Error(`Amount ${amountSats} sats below minimum ${meta.minSendable / 1000} sats for ${lightningAddress}`)
  if (meta.maxSendable && millisats > meta.maxSendable)
    throw new Error(`Amount ${amountSats} sats above maximum ${meta.maxSendable / 1000} sats for ${lightningAddress}`)

  // Step 2: fetch BOLT11 invoice from callback
  const callbackUrl = new URL(meta.callback)
  callbackUrl.searchParams.set('amount', String(millisats))
  const invoiceRes = await fetch(callbackUrl.toString())
  if (!invoiceRes.ok) throw new Error(`LNURL callback failed: HTTP ${invoiceRes.status}`)
  const invoiceData = await invoiceRes.json()
  if (invoiceData.status === 'ERROR') throw new Error(`LNURL callback error: ${invoiceData.reason}`)
  if (!invoiceData.pr) throw new Error(`No payment request in LNURL callback response`)

  return invoiceData.pr as string
}

// ── AES-GCM encryption for stored BOLT11 ────────────────────────────────────
async function encryptBolt11(plaintext: string, b64Key: string): Promise<string> {
  const raw = Uint8Array.from(atob(b64Key), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt'])
  const iv  = crypto.getRandomValues(new Uint8Array(12))
  const ct  = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext))
  const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)))
  return `${b64(iv.buffer)}:${b64(ct)}`
}

// ── GBP → sats conversion ────────────────────────────────────────────────────
async function fetchBtcGbpRate(): Promise<number> {
  try {
    const res  = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=gbp')
    const data = await res.json()
    const rate = data?.bitcoin?.gbp
    if (typeof rate === 'number' && rate > 0) return rate
    throw new Error('bad rate')
  } catch { return 85000 }
}

function gbpToSats(gbp: number, rate: number): number {
  return Math.round((gbp / rate) * 100_000_000)
}

// ── Main handler ─────────────────────────────────────────────────────────────
Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST')
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 })

  const supaUrl  = Deno.env.get('SUPABASE_URL')
  const supaKey  = SECRET_KEYS['default'] ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const anonKey  = PUBLISHABLE_KEYS['default'] ?? Deno.env.get('SUPABASE_ANON_KEY')
  const encKey   = Deno.env.get('BOLT11_ENCRYPTION_KEY')

  const missing = Object.entries({ SUPABASE_URL: supaUrl, secret_key: supaKey, publishable_key: anonKey, BOLT11_ENCRYPTION_KEY: encKey })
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

  let body: { venue_id: string; item_name: string; amount_gbp: number; memo?: string }
  try { body = await req.json() }
  catch { return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 }) }

  const { venue_id, item_name, amount_gbp, memo } = body
  if (!venue_id || !item_name || !amount_gbp || amount_gbp <= 0)
    return new Response(JSON.stringify({ error: 'venue_id, item_name, amount_gbp required' }), { status: 400, headers: { 'Content-Type': 'application/json' } })

  const supabase = createClient(supaUrl!, supaKey!)

  // Fetch venue — must be active and have a lightning_address
  const { data: venue, error: venueErr } = await supabase
    .from('venue_partners')
    .select('id, name, active, lightning_address')
    .eq('id', venue_id)
    .single()

  if (venueErr || !venue)
    return new Response(JSON.stringify({ error: 'Venue not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  if (!venue.active)
    return new Response(JSON.stringify({ error: 'Venue not accepting orders' }), { status: 409, headers: { 'Content-Type': 'application/json' } })
  if (!venue.lightning_address)
    return new Response(JSON.stringify({ error: 'Venue has no Lightning address configured' }), { status: 409, headers: { 'Content-Type': 'application/json' } })

  const btcRate        = await fetchBtcGbpRate()
  const commissionPct  = 15.0
  const commissionGbp  = parseFloat((amount_gbp * commissionPct / 100).toFixed(2))
  const amountSats     = gbpToSats(amount_gbp, btcRate)
  const commissionSats = gbpToSats(commissionGbp, btcRate)
  const expiresAt      = new Date(Date.now() + 10 * 60 * 1000).toISOString()

  console.log(`[create-order] v10 ${user.email} | ${item_name} | GBP${amount_gbp} | ${amountSats} sats | ${venue.lightning_address} | GBP${btcRate}/BTC`)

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
    console.log(`[create-order] v10 LNURL-pay resolved for ${venue.lightning_address} — ${amountSats} sats`)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[create-order] v10 LNURL-pay failed:', msg)
    await supabase.from('merchant_orders').delete().eq('id', mo.id)
    await supabase.from('orders').delete().eq('id', order.id)
    return new Response(JSON.stringify({ error: 'Lightning invoice creation failed', detail: msg }), { status: 502, headers: { 'Content-Type': 'application/json' } })
  }

  // Encrypt and store invoice
  const encrypted = await encryptBolt11(paymentRequest, encKey!)
  await supabase.from('merchant_orders').update({
    bolt11_invoice:      encrypted,
    bolt11_payment_hash: null,
    bolt11_expires_at:   expiresAt,
  }).eq('id', mo.id)
  await supabase.from('orders').update({
    bolt11_invoice:     paymentRequest,
    invoice_expires_at: expiresAt,
    payment_ref:        null,
  }).eq('id', order.id)

  console.log(`[create-order] v10 done order=${order.id} mo=${mo.id} sats=${amountSats} merchant=${venue.lightning_address}`)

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

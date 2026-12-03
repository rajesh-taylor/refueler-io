// Refueler · fee-monitor — CC-fee-monitor v3
// verify_jwt: true restored. Smoke test confirmed v2 (all zeros = correct,
// no paid orders in DB yet beyond test data).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Legacy-Keys-2 (Dec 2026): new API keys. The legacy env names are a fallback only
// until the legacy keys are switched off (14 Dec 2026), then go in step 8.
const SECRET_KEYS: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')
const PUBLISHABLE_KEYS: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}')

// Manual calls only (Rajesh, by hand): the caller sends the secret key named "ops"
// in the apikey header. No "ops" key yet = every call refused (fail closed).
// Deployed with verify_jwt = false: new keys are not JWTs.
async function isOpsCaller(req: Request): Promise<boolean> {
  const expected = SECRET_KEYS['ops']
  if (!expected) return false
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(req.headers.get('apikey') ?? '')),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ])
  const x = new Uint8Array(a), y = new Uint8Array(b)
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (!(await isOpsCaller(req))) {
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const supaUrl = Deno.env.get('SUPABASE_URL')
  const supaKey = SECRET_KEYS['default'] ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

  if (!supaUrl || !supaKey) {
    return new Response(JSON.stringify({ error: 'Server misconfiguration' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const url     = new URL(req.url)
  const rawDays = parseInt(url.searchParams.get('days') ?? '30', 10)
  const days    = Number.isFinite(rawDays) ? Math.min(Math.max(rawDays, 1), 90) : 30
  const venueId = url.searchParams.get('venue_id') ?? null
  const since   = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

  const supabase = createClient(supaUrl, supaKey)

  let query = supabase
    .from('orders')
    .select('id, sats_rate, order_value_gbp, commission_sats, routing_fee_sats, payment_processor, created_at, venue_id, partner')
    .eq('payment_status', 'paid')
    .gte('created_at', since)
    .order('created_at', { ascending: false })

  if (venueId) query = query.eq('venue_id', venueId)

  const { data: orders, error } = await query

  if (error) {
    console.error('[fee-monitor] DB error:', error)
    return new Response(JSON.stringify({ error: 'DB error', detail: error.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  if (!orders || orders.length === 0) {
    return new Response(JSON.stringify({
      window_days: days, venue_filter: venueId,
      total_paid_orders: 0, total_sats_invoiced: 0,
      total_routing_fees_sats: 0, zero_fee_orders: 0,
      external_wallet_orders: 0, fee_missing_orders: 0,
      avg_fee_external_sats: null, max_fee_sats: null,
      zero_fee_pct: null, fee_drag_pct: null,
      by_venue: [], recent_orders: [],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  let totalSatsInvoiced = 0, totalRoutingFees = 0
  let zeroFeeCount = 0, externalCount = 0, feeMissingCount = 0, maxFeeSats = 0
  const externalFees: number[] = []
  const venueMap: Record<string, { venue_id: string; partner: string; orders: number; sats_invoiced: number; routing_fees: number; zero_fee_orders: number; external_orders: number }> = {}

  for (const o of orders) {
    const satsInvoiced = Number(o.commission_sats ?? 0)
    const routingFee   = o.routing_fee_sats
    const vid          = o.venue_id ?? 'unknown'
    const partnerName  = o.partner ?? 'Unknown'

    totalSatsInvoiced += satsInvoiced
    if (!venueMap[vid]) venueMap[vid] = { venue_id: vid, partner: partnerName, orders: 0, sats_invoiced: 0, routing_fees: 0, zero_fee_orders: 0, external_orders: 0 }
    venueMap[vid].orders++
    venueMap[vid].sats_invoiced += satsInvoiced

    if (routingFee === null || routingFee === undefined) {
      feeMissingCount++
    } else if (routingFee === 0) {
      zeroFeeCount++
      venueMap[vid].zero_fee_orders++
    } else {
      const fee = Number(routingFee)
      externalCount++
      totalRoutingFees += fee
      externalFees.push(fee)
      venueMap[vid].routing_fees += fee
      venueMap[vid].external_orders++
      if (fee > maxFeeSats) maxFeeSats = fee
    }
  }

  const avgFeeExternal = externalFees.length > 0
    ? Math.round(externalFees.reduce((a, b) => a + b, 0) / externalFees.length)
    : null

  const recentOrders = orders.slice(0, 20).map(o => ({
    id: o.id, partner: o.partner,
    order_value_gbp: o.order_value_gbp,
    commission_sats: o.commission_sats,
    routing_fee_sats: o.routing_fee_sats,
    fee_type: o.routing_fee_sats === null ? 'unknown' : o.routing_fee_sats === 0 ? 'zero_fee' : 'external_routing',
    created_at: o.created_at,
  }))

  console.log(`[fee-monitor] v3 window=${days}d orders=${orders.length} zero_fee=${zeroFeeCount} external=${externalCount} missing=${feeMissingCount}`)

  return new Response(JSON.stringify({
    window_days: days, venue_filter: venueId,
    generated_at: new Date().toISOString(),
    total_paid_orders: orders.length,
    total_sats_invoiced: totalSatsInvoiced,
    total_routing_fees_sats: totalRoutingFees,
    zero_fee_orders: zeroFeeCount,
    external_wallet_orders: externalCount,
    fee_missing_orders: feeMissingCount,
    avg_fee_external_sats: avgFeeExternal,
    max_fee_sats: externalFees.length > 0 ? maxFeeSats : null,
    zero_fee_pct: orders.length > 0 ? parseFloat(((zeroFeeCount / orders.length) * 100).toFixed(1)) : null,
    fee_drag_pct: totalSatsInvoiced > 0 ? parseFloat(((totalRoutingFees / totalSatsInvoiced) * 100).toFixed(2)) : null,
    by_venue: Object.values(venueMap).sort((a, b) => b.orders - a.orders),
    recent_orders: recentOrders,
  }, null, 2), { status: 200, headers: { 'Content-Type': 'application/json' } })
})

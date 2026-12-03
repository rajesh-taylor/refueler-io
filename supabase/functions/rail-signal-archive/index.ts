// =============================================================
// Refueler · rail-signal-archive — CC-37
// Manual archive workflow for rail_signal_history (demand-intelligence
// track: TfL Line Status, c2c Loadings, Car Park Occupancy, Incidents,
// Stations data). No automatic purge exists anywhere in this system —
// retention is managed entirely by Rajesh running this manually,
// roughly monthly, in two deliberate steps:
//
//   1. mode=stats   — check row count / size before deciding to archive
//   2. mode=export  — download CSV of rows older than `before`
//   3. mode=purge   — AFTER confirming the CSV saved to external drive,
//                      delete those same rows older than `before`
//
// Auth-gated: requires a valid Supabase session Bearer token AND the
// caller must have role 'admin' in merchant_users. This endpoint can
// delete data — it is intentionally not open to merchant/staff roles.
//
// Request:  GET /functions/v1/rail-signal-archive?mode=stats
//           GET /functions/v1/rail-signal-archive?mode=export&before=2026-05-21T00:00:00Z
//           GET /functions/v1/rail-signal-archive?mode=purge&before=2026-05-21T00:00:00Z
//           Authorization: Bearer <supabase_access_token>
// =============================================================

import { createClient } from 'jsr:@supabase/supabase-js@2'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
}

function csvEscape(val: unknown): string {
  if (val === null || val === undefined) return ''
  const s = String(val)
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

Deno.serve(async (req: Request): Promise<Response> => {
  // ── CORS preflight ──
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }

  if (req.method !== 'GET') {
    return new Response(
      JSON.stringify({ error: 'Method not allowed' }),
      { status: 405, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
    )
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!

  // ── Admin gate ──────────────────────────────────────────────
  // verify_jwt:true already confirmed the token is a valid Supabase
  // session. We additionally require merchant_users.role = 'admin',
  // since this endpoint can permanently delete history rows.
  const authHeader = req.headers.get('Authorization') ?? ''
  const token = authHeader.replace(/^Bearer\s+/i, '')

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  })
  const { data: userData, error: userErr } = await userClient.auth.getUser(token)

  if (userErr || !userData?.user) {
    return new Response(
      JSON.stringify({ error: 'Invalid or expired session' }),
      { status: 401, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
    )
  }

  const admin = createClient(supabaseUrl, serviceRoleKey)

  const { data: merchantUser, error: roleErr } = await admin
    .from('merchant_users')
    .select('role')
    .eq('user_id', userData.user.id)
    .maybeSingle()

  if (roleErr || merchantUser?.role !== 'admin') {
    console.error(`[rail-signal-archive] Forbidden — user ${userData.user.id} role: ${merchantUser?.role ?? 'none'}`)
    return new Response(
      JSON.stringify({ error: 'Forbidden — admin role required' }),
      { status: 403, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
    )
  }

  const url = new URL(req.url)
  const mode = url.searchParams.get('mode')
  const before = url.searchParams.get('before')

  // ── mode=stats ──────────────────────────────────────────────
  if (mode === 'stats') {
    const { data, error } = await admin.rpc('rail_signal_history_stats')
    if (error) {
      console.error('[rail-signal-archive] stats error:', error)
      return new Response(
        JSON.stringify({ error: 'Failed to fetch stats' }),
        { status: 500, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
      )
    }
    return new Response(
      JSON.stringify(data),
      { status: 200, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
    )
  }

  // ── mode=export ─────────────────────────────────────────────
  if (mode === 'export') {
    if (!before) {
      return new Response(
        JSON.stringify({ error: '`before` query param required (ISO timestamp), e.g. ?before=2026-05-21T00:00:00Z' }),
        { status: 400, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
      )
    }

    const { data, error } = await admin
      .from('rail_signal_history')
      .select('id, feed, feed_key, status, severity, value_numeric, label, polled_at')
      .lt('polled_at', before)
      .order('polled_at', { ascending: true })

    if (error) {
      console.error('[rail-signal-archive] export error:', error)
      return new Response(
        JSON.stringify({ error: 'Failed to export rows' }),
        { status: 500, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
      )
    }

    const header = ['id', 'feed', 'feed_key', 'status', 'severity', 'value_numeric', 'label', 'polled_at']
    const rows = (data ?? []).map((r: Record<string, unknown>) =>
      header.map((h) => csvEscape(r[h])).join(',')
    )
    const csv = [header.join(','), ...rows].join('\n')

    console.log(`[rail-signal-archive] Exported ${data?.length ?? 0} rows before ${before}`)

    const filenameSafeDate = before.replace(/[:.]/g, '-')
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="rail_signal_history_before_${filenameSafeDate}.csv"`,
        ...CORS_HEADERS,
      },
    })
  }

  // ── mode=purge ───────────────────────────────────────────────
  // Deliberately separate from export. Only call this AFTER the CSV
  // from mode=export with the SAME `before` value is safely saved.
  if (mode === 'purge') {
    if (!before) {
      return new Response(
        JSON.stringify({ error: '`before` query param required — must match the value used for export' }),
        { status: 400, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
      )
    }

    const { error: deleteError, count } = await admin
      .from('rail_signal_history')
      .delete({ count: 'exact' })
      .lt('polled_at', before)

    if (deleteError) {
      console.error('[rail-signal-archive] purge error:', deleteError)
      return new Response(
        JSON.stringify({ error: 'Failed to purge rows' }),
        { status: 500, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
      )
    }

    console.log(`[rail-signal-archive] Purged ${count ?? 0} rows before ${before}`)

    return new Response(
      JSON.stringify({ deleted: count ?? 0, before }),
      { status: 200, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
    )
  }

  return new Response(
    JSON.stringify({ error: 'Invalid mode. Use mode=stats | export | purge' }),
    { status: 400, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
  )
})

// verify-pin v3 — Refueler Edge Function (Clean-up-Fuzz-1: PIN must be 4–8 digits; shared limiter)
// Verifies staff or owner PIN against bcrypt hash stored in merchant_users.
// Called by merchant terminal after magic-link auth. verify_jwt: false — JWT validated manually.
//
// POST { pin_type: "staff" | "owner", pin: "1234" }
// Returns { valid: true } or { valid: false }
// Returns 429 if rate limit exceeded (5 attempts per 5-minute window per user_id)
//
// Rate limit map is in-memory — resets on cold start.
// Hardening note (post-Sim-Close): replace with Redis or Supabase KV when available
// to survive cold starts and scale across multiple Edge Function instances.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import bcrypt from 'npm:bcryptjs@2.4.3';
import { createRateLimiter } from '../_shared/rate-limit.ts';
import { parsePinRequest, pinColumn } from '../_shared/pin.ts';

// Legacy-Keys-2 (Dec 2026): new API keys. The legacy env names are a fallback only
// until the legacy keys are switched off (14 Dec 2026), then go in step 8.
const SECRET_KEYS: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
const PUBLISHABLE_KEYS: Record<string, string> = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}');
const SUPABASE_URL      = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = PUBLISHABLE_KEYS['default'] ?? Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_ROLE_KEY  = SECRET_KEYS['default'] ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const RATE_LIMIT_MAX     = 5;
const RATE_LIMIT_WINDOW  = 5 * 60 * 1000; // 5 minutes in ms

const limiter = createRateLimiter(RATE_LIMIT_MAX, RATE_LIMIT_WINDOW);

const corsHeaders = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // ── 1. Extract and verify JWT ───────────────────────────────────────────────
  const authHeader = req.headers.get('Authorization') ?? '';
  const token      = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // Use anon client to verify the user token — getUser() validates signature
  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: userError } =
    await anonClient.auth.getUser(token);

  if (userError || !user?.id) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const userId = user.id;

  // ── 2. Rate limit check ────────────────────────────────────────────────────
  if (!limiter.check(userId)) {
    return new Response(JSON.stringify({ error: 'Too many attempts' }), {
      status: 429,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // ── 3. Parse request body ──────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const parsed = parsePinRequest(body);
  if (!parsed) {
    return new Response(JSON.stringify({ error: 'Invalid request' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // ── 4. Fetch bcrypt hash via service role (bypasses RLS) ──────────────────
  const serviceClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const { pin } = parsed;
  const column        = pinColumn(parsed.pin_type);

  const { data: rows, error: dbError } = await serviceClient
    .from('merchant_users')
    .select(column)
    .eq('user_id', userId)
    .limit(1);

  if (dbError || !rows || rows.length === 0) {
    return new Response(JSON.stringify({ valid: false }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const row = rows[0] as Record<string, string | null | undefined>;
  const storedHash: string | null = row[column] ?? null;

  if (!storedHash) {
    // bcrypt column not yet seeded for this row — fail safe
    return new Response(JSON.stringify({ valid: false }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // ── 5. bcrypt compare ─────────────────────────────────────────────────────
  const valid = await bcrypt.compare(pin, storedHash);

  if (valid) {
    limiter.reset(userId);
  }

  return new Response(JSON.stringify({ valid }), {
    status: 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});

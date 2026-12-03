// =============================================================
// Refueler · blink-balance — CC-26
// Returns the Blink custodial wallet balance in sats and GBP.
// Auth-gated: requires a valid Supabase session Bearer token.
// CORS: handles OPTIONS preflight for browser fetch (fix CC-26).
// =============================================================
// Calls the Blink GraphQL API server-side so BLINK_API_KEY
// is never exposed in client-side HTML.
//
// Request:  POST /functions/v1/blink-balance
//           Authorization: Bearer <supabase_access_token>
//
// Response: { balanceSats: number, balanceGbp: string }
//
// Env vars required (Supabase Edge Function Secrets):
//   BLINK_API_KEY
//   BLINK_GRAPHQL_URL   https://api.blink.sv/graphql
// =============================================================

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
}

const BLINK_ME_QUERY = `
  query me {
    me {
      defaultAccount {
        wallets {
          id
          walletCurrency
          balance
        }
      }
    }
  }
`

interface BlinkWallet {
  id: string
  walletCurrency: string
  balance: number
}

interface BlinkMeResult {
  data?: {
    me?: {
      defaultAccount?: {
        wallets?: BlinkWallet[]
      }
    }
  }
  errors?: Array<{ message: string }>
}

// Fetch BTC/GBP spot price from CoinGecko (no API key required)
async function fetchGbpRate(): Promise<number | null> {
  try {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=gbp',
      { signal: AbortSignal.timeout(4000) }
    )
    if (!res.ok) return null
    const j = await res.json()
    return j?.bitcoin?.gbp ?? null
  } catch {
    return null
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  // ── CORS preflight ──────────────────────────────────────────
  // Browsers send OPTIONS before POST. Without this, the browser
  // blocks the request entirely (shows 'Load failed' in the tile).
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }

  // JWT verification is handled by Supabase (verify_jwt: true)
  // — any request reaching here already has a valid session token.

  if (req.method !== 'POST' && req.method !== 'GET') {
    return new Response(
      JSON.stringify({ error: 'Method not allowed' }),
      { status: 405, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
    )
  }

  const blinkApiKey = Deno.env.get('BLINK_API_KEY')
  const blinkUrl    = Deno.env.get('BLINK_GRAPHQL_URL') ?? 'https://api.blink.sv/graphql'

  if (!blinkApiKey) {
    console.error('[blink-balance] BLINK_API_KEY not set')
    return new Response(
      JSON.stringify({ error: 'BLINK_API_KEY not configured' }),
      { status: 500, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
    )
  }

  // ── 1. Query Blink for wallet balance ──
  let blinkData: BlinkMeResult
  try {
    const blinkRes = await fetch(blinkUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-KEY': blinkApiKey,
      },
      body: JSON.stringify({ query: BLINK_ME_QUERY }),
      signal: AbortSignal.timeout(8000),
    })

    if (!blinkRes.ok) {
      const txt = await blinkRes.text()
      console.error(`[blink-balance] Blink HTTP error ${blinkRes.status}: ${txt}`)
      return new Response(
        JSON.stringify({ error: `Blink API error: ${blinkRes.status}` }),
        { status: 502, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
      )
    }

    blinkData = await blinkRes.json()
  } catch (e) {
    console.error('[blink-balance] Blink fetch failed:', e)
    return new Response(
      JSON.stringify({ error: 'Blink API unreachable' }),
      { status: 502, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
    )
  }

  // ── 2. Extract BTC wallet balance (sats) ──
  const wallets = blinkData.data?.me?.defaultAccount?.wallets ?? []
  const btcWallet = wallets.find((w: BlinkWallet) => w.walletCurrency === 'BTC')

  if (!btcWallet) {
    // Blink accounts may have USD + BTC wallets; BTC wallet is required
    const currencies = wallets.map((w: BlinkWallet) => w.walletCurrency).join(', ')
    console.error(`[blink-balance] No BTC wallet found. Available: ${currencies}`)
    return new Response(
      JSON.stringify({ error: 'No BTC wallet found on Blink account' }),
      { status: 404, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
    )
  }

  const balanceSats: number = btcWallet.balance

  // ── 3. Convert sats → GBP ──
  const gbpRate = await fetchGbpRate()
  let balanceGbp = ''
  if (gbpRate !== null && balanceSats >= 0) {
    const btcAmount = balanceSats / 100_000_000
    const gbpAmount = btcAmount * gbpRate
    // Format to 2dp, e.g. "1.24"
    balanceGbp = gbpAmount.toFixed(2)
  }

  console.log(`[blink-balance] Balance: ${balanceSats} sats${balanceGbp ? ' ≈ £' + balanceGbp : ''}`)

  return new Response(
    JSON.stringify({ balanceSats, balanceGbp }),
    { status: 200, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } }
  )
})

// create-order · pure input handling (Clean-up-Fuzz-1, Dec 2026).
// No I/O except through the fetch function passed in, so the fuzz suite can drive it.

export const MAX_ORDER_GBP = 500;
export const MAX_ITEM_NAME = 200;
export const RATE_MIN_GBP = 5_000;      // a BTC/GBP price outside these bounds is treated as broken
export const RATE_MAX_GBP = 500_000;
export const RATE_TIMEOUT_MS = 5_000;
export const COMMISSION_MAX_PCT = 50;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OrderBody = { venue_id: string; item_name: string; amount_gbp: number; memo?: string };

/** Returns the checked body, or a reason string for a 400. */
export function parseOrderBody(body: unknown): OrderBody | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'body must be a JSON object';
  const b = body as Record<string, unknown>;
  if (typeof b.venue_id !== 'string' || !UUID_RE.test(b.venue_id)) return 'venue_id must be a UUID';
  if (typeof b.item_name !== 'string' || !b.item_name.trim() || b.item_name.length > MAX_ITEM_NAME)
    return `item_name must be 1–${MAX_ITEM_NAME} characters`;
  const a = b.amount_gbp;
  if (typeof a !== 'number' || !Number.isFinite(a) || a <= 0 || a > MAX_ORDER_GBP)
    return `amount_gbp must be a number above 0 and at most ${MAX_ORDER_GBP}`;
  if (Math.round(a * 100) / 100 !== a) return 'amount_gbp must have at most 2 decimal places';
  if (b.memo !== undefined && (typeof b.memo !== 'string' || b.memo.length > MAX_ITEM_NAME))
    return 'memo must be a short string';
  return { venue_id: b.venue_id, item_name: b.item_name.trim(), amount_gbp: a, memo: b.memo as string | undefined };
}

export function gbpToSats(gbp: number, rate: number): number {
  return Math.round((gbp / rate) * 100_000_000);
}

export function isSaneRate(rate: unknown): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate >= RATE_MIN_GBP && rate <= RATE_MAX_GBP;
}

/** Live BTC/GBP price, or null. Fails closed: no stale fallback (Clean-up-Fuzz-1). */
export async function fetchBtcGbpRate(fetchFn: typeof fetch = fetch, timeoutMs = RATE_TIMEOUT_MS): Promise<number | null> {
  try {
    const res = await fetchFn('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=gbp',
      { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const data = await res.json();
    const rate = data?.bitcoin?.gbp;
    return isSaneRate(rate) ? rate : null;
  } catch {
    return null;
  }
}

/** Commission % for a venue: its own value if valid, else null (fail closed). */
export function commissionPct(v: unknown): number | null {
  const n = typeof v === 'string' ? (v.trim() ? Number(v) : NaN) : v;   // numeric columns can arrive as strings
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= COMMISSION_MAX_PCT ? n : null;
}


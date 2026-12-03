// Shared LNURL-pay input checks (Clean-up-Fuzz-1, Dec 2026). Used by create-order and
// update-lightning-address. Fuzz-tested in supabase/functions/tests/lnurl.fuzz.test.ts.

/** Normalised user@domain, or throws. */
export function parseLightningAddress(address: string): { user: string; domain: string; address: string } {
  const parts = address.trim().toLowerCase().split('@');
  if (parts.length !== 2) throw new Error('Address must be in user@domain format');
  const [user, domain] = parts;
  if (!/^[a-z0-9._+-]{1,64}$/.test(user)) throw new Error('Address user part may use a-z 0-9 . _ + - only');
  if (!isPublicDomain(domain)) throw new Error('Address domain must be a public domain name');
  return { user, domain, address: `${user}@${domain}` };
}

/** user@domain → LNURL-pay metadata URL, or throws. */
export function lnurlpUrl(address: string): string {
  const { user, domain } = parseLightningAddress(address);
  return `https://${domain}/.well-known/lnurlp/${user}`;
}

/** A DNS name with a dot and letters in its last label: no IPs, ports, paths or localhost. */
export function isPublicDomain(domain: string): boolean {
  if (domain.length > 253) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  if (!labels.every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return false;
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,63}$/.test(tld)) return false;
  return !['localhost', 'local', 'internal', 'test', 'invalid'].includes(tld);
}

/** Checks the shape of LNURL-pay step-1 metadata. Returns callback and limits (msat) or throws. */
export function checkPayMetaShape(meta: unknown): { callback: URL; min: number; max: number } {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new Error('LNURL metadata is not an object');
  const m = meta as Record<string, unknown>;
  if (m.status === 'ERROR') throw new Error(`LNURL error: ${String(m.reason ?? 'unknown').slice(0, 200)}`);
  if (typeof m.callback !== 'string') throw new Error('No callback in LNURL response');
  let callback: URL;
  try { callback = new URL(m.callback); } catch { throw new Error('LNURL callback is not a URL'); }
  if (callback.protocol !== 'https:') throw new Error('LNURL callback must be https');
  const min = typeof m.minSendable === 'number' ? m.minSendable : NaN;
  const max = typeof m.maxSendable === 'number' ? m.maxSendable : NaN;
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 1 || max < min)
    throw new Error('LNURL minSendable/maxSendable missing or invalid');
  return { callback, min, max };
}

/** Checks LNURL-pay step-1 metadata for an amount. Returns the callback URL or throws. */
export function checkPayMeta(meta: unknown, millisats: number): URL {
  const { callback, min, max } = checkPayMetaShape(meta);
  if (millisats < min) throw new Error(`Amount below minimum ${Math.ceil(min / 1000)} sats`);
  if (millisats > max) throw new Error(`Amount above maximum ${Math.floor(max / 1000)} sats`);
  return callback;
}

/** Checks the LNURL-pay callback response. Returns the BOLT11 or throws. */
export function checkInvoiceResponse(data: unknown): string {
  if (!data || typeof data !== 'object') throw new Error('LNURL callback response is not an object');
  const d = data as Record<string, unknown>;
  if (d.status === 'ERROR') throw new Error(`LNURL callback error: ${String(d.reason ?? 'unknown').slice(0, 200)}`);
  if (typeof d.pr !== 'string' || !/^ln(bc|tb|bcrt)[0-9a-z]+$/i.test(d.pr))
    throw new Error('No valid payment request in LNURL callback response');
  return d.pr;
}

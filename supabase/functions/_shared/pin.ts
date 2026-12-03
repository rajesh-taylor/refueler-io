// PIN request checks (verify-pin, update-lightning-address) (Clean-up-Fuzz-1, Dec 2026). Fuzz-tested.

export const PIN_RE = /^\d{4,8}$/;

export type PinRequest = { pin_type: 'staff' | 'owner'; pin: string };

/** The checked request, or null for a 400. */
export function parsePinRequest(body: unknown): PinRequest | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { pin_type, pin } = body as Record<string, unknown>;
  if (pin_type !== 'staff' && pin_type !== 'owner') return null;
  if (typeof pin !== 'string' || !PIN_RE.test(pin)) return null;
  return { pin_type, pin };
}

export function pinColumn(t: PinRequest['pin_type']): 'staff_pin_bcrypt' | 'owner_pin_bcrypt' {
  return t === 'staff' ? 'staff_pin_bcrypt' : 'owner_pin_bcrypt';
}

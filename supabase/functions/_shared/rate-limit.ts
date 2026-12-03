// In-memory attempt limiter (verify-pin, update-lightning-address). Resets on cold start.
// Clean-up-Fuzz-1: one tested copy instead of two; clock injectable for tests; map pruned.

export interface RateLimiter {
  check(key: string): boolean; // true = allowed (and counted)
  reset(key: string): void;
  size(): number;
}

export function createRateLimiter(max: number, windowMs: number, now: () => number = Date.now, maxKeys = 10_000): RateLimiter {
  const store = new Map<string, { count: number; windowStart: number }>();
  return {
    check(key) {
      const t = now();
      const entry = store.get(key);
      if (!entry || t - entry.windowStart >= windowMs || t < entry.windowStart) {
        if (!entry && store.size >= maxKeys) {
          for (const [k, v] of store) if (t - v.windowStart >= windowMs) store.delete(k);
          if (store.size >= maxKeys) return false; // still full of live windows: fail closed
        }
        store.set(key, { count: 1, windowStart: t });
        return true;
      }
      if (entry.count >= max) return false;
      entry.count++;
      return true;
    },
    reset(key) { store.delete(key); },
    size() { return store.size; },
  };
}

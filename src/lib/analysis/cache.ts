type Options<T> = {
  ttlMs: number;
  maxEntries: number;
  /** Results that must not be served again, such as failures, return false. */
  keep: (value: T) => boolean;
};

/** In-process cache; equal requests also share a load that is still running. */
export function createResultCache<T>({ ttlMs, maxEntries, keep }: Options<T>) {
  const entries = new Map<string, { result: Promise<T>; expiresAt: number }>();

  return async (key: string, load: () => Promise<T>): Promise<T> => {
    const now = Date.now();
    for (const [other, { expiresAt }] of entries) if (expiresAt <= now) entries.delete(other);
    const cached = entries.get(key);
    if (cached) return cached.result;

    // Counted from the start of the load, so data is never older than the limit.
    const entry = { result: load(), expiresAt: now + ttlMs };
    if (entries.size < maxEntries) entries.set(key, entry);
    let usable = false;
    try {
      const value = await entry.result;
      usable = keep(value);
      return value;
    } finally {
      if (!usable && entries.get(key) === entry) entries.delete(key);
    }
  };
}

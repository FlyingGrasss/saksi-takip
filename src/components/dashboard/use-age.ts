"use client";

import { useEffect, useState } from "react";

/** Keeps a server-measured age growing between polls. */
export function useAgeSeconds(secondsAtSync: number | null, syncedAt: number): number | null {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const id = window.setInterval(update, 5_000);
    return () => window.clearInterval(id);
  }, []);

  if (secondsAtSync === null || now === null) return secondsAtSync;
  return Math.max(0, secondsAtSync + (now - syncedAt) / 1000);
}

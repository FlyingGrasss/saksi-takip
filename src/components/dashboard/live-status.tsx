"use client";

import { useEffect, useState } from "react";
import { LiveDot } from "@/components/ui";
import { formatRelativeSeconds } from "@/lib/format";

const STALE_AFTER_SECONDS = 120;

export function LiveStatus({
  lastSeenSeconds,
  syncedAt,
  disconnected,
}: {
  lastSeenSeconds: number | null;
  syncedAt: number;
  disconnected: boolean;
}) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const id = window.setInterval(update, 5_000);
    return () => window.clearInterval(id);
  }, []);

  const ageSeconds =
    lastSeenSeconds === null
      ? null
      : now === null
        ? lastSeenSeconds
        : Math.max(0, lastSeenSeconds + (now - syncedAt) / 1000);

  const stale = disconnected || ageSeconds === null || ageSeconds > STALE_AFTER_SECONDS;
  const connectionState = disconnected
    ? "Akış kesildi"
    : stale
      ? "Gecikmeli veri"
      : "Canlı akış";

  return (
    <>
      <span role="status" className="sr-only">
        {connectionState}
      </span>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5 font-medium text-ink">
          <LiveDot stale={stale} />
          {stale ? "Gecikmeli" : "Canlı"}
        </span>
        <span aria-hidden="true">·</span>
        <span>güncellendi: {formatRelativeSeconds(ageSeconds)}</span>
      </p>
    </>
  );
}

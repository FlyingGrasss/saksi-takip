"use client";

import { LiveDot } from "@/components/ui";
import { formatRelativeSeconds } from "@/lib/format";
import { OFFLINE_AFTER_SECONDS } from "./device";
import { useAgeSeconds } from "./use-age";

export function LiveStatus({
  lastSeenSeconds,
  syncedAt,
  disconnected,
}: {
  lastSeenSeconds: number | null;
  syncedAt: number;
  disconnected: boolean;
}) {
  const ageSeconds = useAgeSeconds(lastSeenSeconds, syncedAt);
  const stale = disconnected || ageSeconds === null || ageSeconds > OFFLINE_AFTER_SECONDS;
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

"use client";

import { LiveDot } from "@/components/ui";
import { formatRelativeSeconds } from "@/lib/format";
import { useAgeSeconds } from "./use-age";

export function LiveStatus({
  lastSeenSeconds,
  syncedAt,
  disconnected,
  offlineAfterSeconds,
}: {
  lastSeenSeconds: number | null;
  syncedAt: number;
  disconnected: boolean;
  /** Null when the settings could not be read; freshness is then unknown. */
  offlineAfterSeconds: number | null;
}) {
  const ageSeconds = useAgeSeconds(lastSeenSeconds, syncedAt);
  const unknown = !disconnected && offlineAfterSeconds === null;
  const stale =
    disconnected ||
    ageSeconds === null ||
    offlineAfterSeconds === null ||
    ageSeconds > offlineAfterSeconds;
  const connectionState = disconnected
    ? "Akış kesildi"
    : unknown
      ? "Veri güncelliği bilinmiyor"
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
          {unknown ? "Güncellik bilinmiyor" : stale ? "Gecikmeli" : "Canlı"}
        </span>
        <span aria-hidden="true">·</span>
        <span>güncellendi: {formatRelativeSeconds(ageSeconds)}</span>
      </p>
    </>
  );
}

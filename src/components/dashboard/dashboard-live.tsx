"use client";

import { AlertIcon } from "@/components/icons";
import { EmptyState } from "@/components/ui";
import { formatClock } from "@/lib/format";
import type { DeviceState, LastValid, Snapshot } from "@/lib/types";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { DeviceCard } from "./device-card";
import { ElectrodeChartCard } from "./electrode-chart-card";
import { channelNames, keepLastValid } from "./helpers";
import { LiveStatus } from "./live-status";
import { PotGrid } from "./pot-grid";
import type { PotProfiles } from "./profiles";
import { ProfilesError } from "./profiles-error";
import { SensorStats } from "./sensor-stats";

const POLL_INTERVAL_MS = 5_000;
const SNAPSHOT_URL = "/api/readings?minutes=60";

type SnapshotResponse = Snapshot & { serverTime?: string; device?: DeviceState | null };

type SyncPoint = {
  serverTime: string | null;
  lastSeenSeconds: number | null;
  syncedAt: number;
};

/** Render with `key={mode}`: one mounted instance only ever shows one mode. */
export function DashboardLive({
  initialSnapshot,
  initialDevice,
  earlierValues,
  offlineAfterSeconds,
  pots,
}: {
  initialSnapshot: Snapshot;
  /** For sensors the first snapshot lacks; null when that search failed. */
  earlierValues: Partial<LastValid> | null;
  /** From the settings at page load; null when they could not be read. */
  offlineAfterSeconds: number | null;
  /** Null in the demo view. */
  initialDevice: DeviceState | null;
  /** From the server render only; the poll below never reloads it. */
  pots: PotProfiles;
}) {
  const router = useRouter();
  const mode = initialSnapshot.mode;
  const [snapshot, setSnapshot] = useState<Snapshot>(initialSnapshot);
  // Kept here so a value that goes missing later needs no extra query per poll.
  const [lastValid, setLastValid] = useState<LastValid>(() =>
    keepLastValid(earlierValues, initialSnapshot.latest),
  );
  const [sync, setSync] = useState<SyncPoint>(() => ({
    serverTime: null,
    lastSeenSeconds: initialSnapshot.lastSeenSeconds,
    syncedAt: Date.now(),
  }));
  const [device, setDevice] = useState<DeviceState | null>(initialDevice);
  const [streamLost, setStreamLost] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);

  const load = useCallback(async () => {
    if (document.hidden || inFlightRef.current) return;

    inFlightRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);

    try {
      const response = await fetch(SNAPSHOT_URL, {
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const payload = (await response.json()) as SnapshotResponse;
      if (!payload || !Array.isArray(payload.readings)) {
        throw new Error("Geçersiz yanıt");
      }
      if (controller.signal.aborted) return;
      if (payload.mode !== mode) {
        // The view cookie changed, maybe in another tab: drop these rows and let
        // the server render the page again in the new mode.
        router.refresh();
        return;
      }

      const syncedAt = Date.now();
      const lastSeenSeconds = payload.lastSeenSeconds ?? null;

      setSnapshot({
        mode: payload.mode,
        deviceId: payload.deviceId,
        bucketMinutes: payload.bucketMinutes,
        readings: payload.readings,
        // Never a bucket of the series: its time is not a measurement time.
        latest: payload.latest ?? null,
        lastSeenSeconds,
      });
      setLastValid((previous) => keepLastValid(previous, payload.latest ?? null));
      setDevice(payload.device ?? (mode === "live" ? { status: "error" } : null));
      setSync({
        serverTime: payload.serverTime ?? null,
        lastSeenSeconds,
        syncedAt,
      });
      setStreamLost(false);
    } catch {
      // Unmounting and "retry" also abort; only a deadline means a lost stream.
      const superseded = abortRef.current !== controller;
      if (!superseded && (timedOut || !controller.signal.aborted)) setStreamLost(true);
    } finally {
      window.clearTimeout(timeoutId);
      if (abortRef.current === controller) {
        abortRef.current = null;
        inFlightRef.current = false;
      }
    }
  }, [mode, router]);

  const retry = useCallback(() => {
    abortRef.current?.abort();
    inFlightRef.current = false;
    void load();
  }, [load]);

  useEffect(() => {
    const poll = () => {
      if (document.hidden) return;
      void load();
    };

    const id = window.setInterval(poll, POLL_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (!document.hidden) void load();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      abortRef.current?.abort();
    };
  }, [load]);

  const names = channelNames(pots);

  return (
    <div>
      {streamLost ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn-line bg-warn-surface px-3 py-2">
          <p className="flex items-center gap-2 text-xs text-warn">
            <AlertIcon className="size-3.5 shrink-0" />
            Canlı akış kesildi — son bilinen veriler gösteriliyor
          </p>
          <button
            type="button"
            onClick={retry}
            className="rounded-md border border-warn-line-strong bg-surface px-2.5 py-1 text-xs font-medium text-warn-strong transition-colors hover:border-warn"
          >
            Yeniden dene
          </button>
        </div>
      ) : null}

      {/* Synthetic data must not be announced as a live device. */}
      {mode === "live" ? (
        <div className="mb-3">
          <LiveStatus
            lastSeenSeconds={sync.lastSeenSeconds}
            syncedAt={sync.syncedAt}
            disconnected={streamLost}
            offlineAfterSeconds={offlineAfterSeconds}
          />
        </div>
      ) : null}

      {snapshot.latest ? (
        <SensorStats
          snapshot={snapshot}
          lastValid={lastValid}
          lookupFailed={earlierValues === null}
        />
      ) : (
        <EmptyState
          title="Henüz ölçüm yok"
          description="Cihaz bağlandığında elektrot gerilimleri ve sensör verileri burada görünür. Bağlantıyı kurmak için kurulum adımlarını izleyin."
        >
          <Link
            href="/setup"
            className="rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:border-line-hover"
          >
            Kuruluma git
          </Link>
        </EmptyState>
      )}

      {mode === "live" && device ? (
        <DeviceCard
          device={device}
          syncedAt={sync.syncedAt}
          streamLost={streamLost}
          lastReadingAt={snapshot.latest?.recordedAt ?? null}
          offlineAfterSeconds={offlineAfterSeconds}
        />
      ) : null}

      <div className="mb-2 mt-6 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold text-ink">Saksılar</h2>
        {pots.status === "ready" ? (
          <p className="text-xs text-muted">
            Su eksiği = hedef − güncel ağırlık · 1 g ≈ 1 mL
          </p>
        ) : null}
      </div>
      {pots.status === "error" ? <ProfilesError /> : null}
      <PotGrid snapshot={snapshot} lastValid={lastValid} pots={pots} />

      {snapshot.latest ? (
        <ElectrodeChartCard readings={snapshot.readings} names={names} />
      ) : null}

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted">
        <p>
          Cihaz:{" "}
          <span className="font-mono text-[11px] text-ink">
            {mode === "demo" ? "demo" : snapshot.deviceId}
          </span>
        </p>
        <p>
          Son ölçüm:{" "}
          <span className="tabular text-ink">
            {snapshot.latest ? formatClock(snapshot.latest.recordedAt) : "—"}
          </span>
        </p>
      </footer>
    </div>
  );
}

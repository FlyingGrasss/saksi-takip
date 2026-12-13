"use client";

import { AlertIcon } from "@/components/icons";
import { AlertList } from "@/components/ui";
import { formatClock } from "@/lib/format";
import { buildAlerts } from "@/lib/thresholds";
import type { Snapshot } from "@/lib/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { ElectrodeChartCard } from "./electrode-chart-card";
import { LiveStatus } from "./live-status";
import { PotGrid } from "./pot-grid";
import { SensorStats } from "./sensor-stats";

const POLL_INTERVAL_MS = 5_000;
const SNAPSHOT_URL = "/api/readings?minutes=60";

type SnapshotResponse = Snapshot & { serverTime?: string };

type SyncPoint = {
  serverTime: string | null;
  lastSeenSeconds: number | null;
  syncedAt: number;
};

export function DashboardLive({
  initialSnapshot,
}: {
  initialSnapshot: Snapshot;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>(initialSnapshot);
  const [sync, setSync] = useState<SyncPoint>(() => ({
    serverTime: null,
    lastSeenSeconds: initialSnapshot.lastSeenSeconds,
    syncedAt: Date.now(),
  }));
  const [streamLost, setStreamLost] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);

  const load = useCallback(async () => {
    if (document.hidden || inFlightRef.current) return;

    inFlightRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 10_000);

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

      const syncedAt = Date.now();
      const lastSeenSeconds = payload.lastSeenSeconds ?? null;

      setSnapshot({
        mode: payload.mode,
        deviceId: payload.deviceId,
        bucketMinutes: payload.bucketMinutes,
        readings: payload.readings,
        latest:
          payload.latest ??
          payload.readings[payload.readings.length - 1] ??
          null,
        lastSeenSeconds,
      });
      setSync({
        serverTime: payload.serverTime ?? null,
        lastSeenSeconds,
        syncedAt,
      });
      setStreamLost(false);
    } catch {
      if (!controller.signal.aborted) setStreamLost(true);
    } finally {
      window.clearTimeout(timeoutId);
      if (abortRef.current === controller) {
        abortRef.current = null;
        inFlightRef.current = false;
      }
    }
  }, []);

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

  return (
    <div>
      <AlertList alerts={buildAlerts(snapshot.latest)} />

      {streamLost ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#f0dfb9] bg-[#fdf8ec] px-3 py-2">
          <p className="flex items-center gap-2 text-xs text-[#a16207]">
            <AlertIcon className="size-3.5 shrink-0" />
            Canlı akış kesildi — son bilinen veriler gösteriliyor
          </p>
          <button
            type="button"
            onClick={retry}
            className="rounded-md border border-[#e8d3a4] bg-surface px-2.5 py-1 text-xs font-medium text-[#854d0e] transition-colors hover:border-[#a16207]"
          >
            Yeniden dene
          </button>
        </div>
      ) : null}

      <div className="mb-3">
        <LiveStatus
          lastSeenSeconds={sync.lastSeenSeconds}
          syncedAt={sync.syncedAt}
          disconnected={streamLost}
        />
      </div>

      <SensorStats snapshot={snapshot} />

      <h2 className="mb-2 mt-6 text-sm font-semibold text-ink">Saksılar</h2>
      <PotGrid readings={snapshot.readings} />

      <ElectrodeChartCard readings={snapshot.readings} />

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted">
        <p>
          Cihaz:{" "}
          <span className="font-mono text-[11px] text-ink">{snapshot.deviceId}</span>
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

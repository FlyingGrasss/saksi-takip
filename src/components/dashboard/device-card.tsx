"use client";

import { AlertIcon } from "@/components/icons";
import { Card, LiveDot, Pill } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDateTime, formatRelativeSeconds } from "@/lib/format";
import type { DeviceState } from "@/lib/types";
import { deviceView, OFFLINE_AFTER_SECONDS, type DeviceRow, type DeviceView } from "./device";
import { NO_DATA } from "./helpers";
import { useAgeSeconds } from "./use-age";

const CONNECTION: Record<
  DeviceView["connection"],
  { label: string; tone: "ok" | "danger" | "neutral" }
> = {
  online: { label: "Çevrimiçi", tone: "ok" },
  offline: { label: "Çevrimdışı", tone: "danger" },
  unknown: { label: "Bilinmiyor", tone: "neutral" },
};

const VALUE_TONES: Record<DeviceRow["tone"], string> = {
  neutral: "text-ink",
  ok: "text-[#15803d]",
  warn: "text-[#a16207]",
  danger: "text-[#b91c1c]",
};

function Item({ label, value, tone, hint }: DeviceRow) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5">
        <span
          className={cn(
            "tabular text-sm font-medium [overflow-wrap:anywhere]",
            VALUE_TONES[tone],
          )}
        >
          {value}
        </span>
        {hint ? <span className="block text-[11px] text-muted">{hint}</span> : null}
      </dd>
    </div>
  );
}

export function DeviceCard({
  device,
  syncedAt,
  streamLost,
  lastReadingAt,
}: {
  device: DeviceState;
  syncedAt: number;
  streamLost: boolean;
  lastReadingAt: string | null;
}) {
  const age = useAgeSeconds(device.status === "ready" ? device.lastSeenSeconds : null, syncedAt);
  const view =
    device.status === "ready" ? deviceView(device, age ?? device.lastSeenSeconds, streamLost) : null;
  const connection = CONNECTION[view?.connection ?? "unknown"];

  return (
    <Card className="mt-3 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold text-ink">Cihaz (ESP32)</h2>
        <Pill tone={connection.tone}>
          <LiveDot stale={view?.connection !== "online"} />
          {connection.label}
        </Pill>
      </div>
      <p className="mt-1 text-[11px] text-muted">
        {view ? `Son bağlantı: ${formatRelativeSeconds(age)} · ` : null}
        {OFFLINE_AFTER_SECONDS / 60} dakikadan uzun süre bağlanmazsa çevrimdışı sayılır.
      </p>

      {device.status === "error" ? (
        <p role="alert" className="mt-3 flex items-start gap-2 text-xs text-[#b91c1c]">
          <AlertIcon className="mt-0.5 size-3.5 shrink-0" />
          Cihaz durumu yüklenemedi. Ölçümler bundan etkilenmez.
        </p>
      ) : null}
      {device.status === "none" ? (
        <p className="mt-3 text-xs text-muted">Cihazdan henüz durum bilgisi gelmedi.</p>
      ) : null}

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-3 lg:grid-cols-5">
        {view?.rows.map((item) => (
          <Item key={item.label} {...item} />
        ))}
        <Item
          label="Son ölçüm zamanı"
          value={lastReadingAt ? formatDateTime(lastReadingAt) : NO_DATA}
          tone="neutral"
          hint={null}
        />
      </dl>
    </Card>
  );
}

import { Stat } from "@/components/ui";
import { formatDateTime, formatNumber } from "@/lib/format";
import type { LastValid, Reading, SensorKey, Snapshot } from "@/lib/types";
import { NO_DATA } from "./helpers";

const SENSORS: ReadonlyArray<{ key: SensorKey; label: string; unit: string }> = [
  // One probe for the whole device, so these never belong to a single pot.
  { key: "soilTempC", label: "Toprak Sıcaklığı (ortak sensör)", unit: "°C" },
  { key: "soilMoisture", label: "Toprak Nemi (ortak sensör)", unit: "%" },
  { key: "airTempC", label: "Hava Sıcaklığı", unit: "°C" },
  { key: "airHumidity", label: "Hava Nemi", unit: "%" },
];

function firstValue(readings: Reading[], key: SensorKey): number | null {
  for (const reading of readings) {
    const value = reading[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function deltaHint(
  readings: Reading[],
  key: SensorKey,
  latestValue: number | null,
  unit: string,
): string {
  const first = firstValue(readings, key);
  if (first === null || latestValue === null) return "1 saatlik değişim: —";

  // Rounded first, so a tiny change never reads "-0,0" or "+0,0".
  const delta = Math.round((latestValue - first) * 10) / 10 || 0;
  const sign = delta > 0 ? "+" : "";
  return `${sign}${formatNumber(delta, 1)} ${unit} / saat`;
}

export function SensorStats({
  snapshot,
  lastValid,
  lookupFailed,
}: {
  snapshot: Snapshot;
  lastValid: LastValid;
  /** The search for earlier values failed, so "none" cannot be claimed. */
  lookupFailed: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {SENSORS.map(({ key, label, unit }) => {
        const raw = snapshot.latest?.[key];
        const value = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
        const known = lastValid[key];
        const time = known ? formatDateTime(known.at) : null;
        const hint =
          value !== null
            ? `Ölçüm: ${time} · ${deltaHint(snapshot.readings, key, value, unit)}`
            : time
              ? `Şu an okunamıyor. Son geçerli değer: ${time}`
              : lookupFailed
                ? "Şu an okunamıyor. Önceki değer yüklenemedi."
                : "Son 24 saatte geçerli ölçüm yok";

        return (
          <Stat
            key={key}
            label={label}
            value={known ? formatNumber(known.value, 1) : NO_DATA}
            unit={known ? unit : undefined}
            hint={hint}
          />
        );
      })}
    </div>
  );
}

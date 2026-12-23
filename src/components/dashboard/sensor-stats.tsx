import { Stat } from "@/components/ui";
import { formatNumber } from "@/lib/format";
import type { Reading, Snapshot } from "@/lib/types";
import { NO_DATA } from "./helpers";

type SensorKey = "soilTempC" | "soilMoisture" | "airTempC" | "airHumidity";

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

  const delta = latestValue - first;
  const sign = delta > 0 ? "+" : "";
  return `${sign}${formatNumber(delta, 1)} ${unit} / saat`;
}

export function SensorStats({ snapshot }: { snapshot: Snapshot }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {SENSORS.map(({ key, label, unit }) => {
        const raw = snapshot.latest?.[key];
        const value = typeof raw === "number" && Number.isFinite(raw) ? raw : null;

        return (
          <Stat
            key={key}
            label={label}
            value={value === null ? NO_DATA : formatNumber(value, 1)}
            unit={value === null ? undefined : unit}
            hint={deltaHint(snapshot.readings, key, value, unit)}
          />
        );
      })}
    </div>
  );
}

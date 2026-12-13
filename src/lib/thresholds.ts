import { formatNumber } from "@/lib/format";
import { POTS } from "./pots";
import type { PotAlert, Reading } from "./types";

export type PotStatus = "low" | "ok" | "high";

export function potStatus(index: number, mv: number | null | undefined): PotStatus {
  const pot = POTS.find((item) => item.index === index);
  if (!pot || mv === null || mv === undefined) return "ok";
  const [min, max] = pot.band;
  if (mv < min) return "low";
  if (mv > max) return "high";
  return "ok";
}

export const STATUS_LABELS: Record<PotStatus, string> = {
  low: "Düşük",
  ok: "Dengeli",
  high: "Yüksek",
};

export function buildAlerts(reading: Reading | null): PotAlert[] {
  if (!reading) return [];
  const alerts: PotAlert[] = [];

  POTS.forEach((pot) => {
    const mv = reading.electrodeMv[pot.index];
    const status = potStatus(pot.index, mv);
    if (status === "low") {
      alerts.push({
        key: `pot-${pot.index}-low`,
        title: `${pot.name} gerilimi düşük`,
        detail: `${formatNumber(mv, 1)} mV — beklenen ${pot.band[0]}–${pot.band[1]} mV`,
        severity: "warning",
      });
    }
    if (status === "high") {
      alerts.push({
        key: `pot-${pot.index}-high`,
        title: `${pot.name} gerilimi yüksek`,
        detail: `${formatNumber(mv, 1)} mV — beklenen ${pot.band[0]}–${pot.band[1]} mV`,
        severity: "warning",
      });
    }
  });

  if (reading.soilMoisture !== null && reading.soilMoisture < 25) {
    alerts.push({
      key: "moisture-low",
      title: "Toprak çok kuru",
      detail: `Nem %${formatNumber(reading.soilMoisture, 1)} — yüzde 25'in altında sulama gerekli`,
      severity: "danger",
    });
  }

  if (reading.airTempC !== null && reading.airTempC > 32) {
    alerts.push({
      key: "air-temp-high",
      title: "Hava sıcaklığı yüksek",
      detail: `${formatNumber(reading.airTempC, 1)} °C — bitkiler için 32 °C üzeri riskli`,
      severity: "danger",
    });
  }

  if (reading.soilTempC !== null && (reading.soilTempC < 12 || reading.soilTempC > 28)) {
    alerts.push({
      key: "soil-temp",
      title: "Toprak sıcaklığı beklenen aralık dışında",
      detail: `${formatNumber(reading.soilTempC, 1)} °C — sağlıklı aralık 12–28 °C`,
      severity: "warning",
    });
  }

  // Danger first; Array.prototype.sort is stable, so ties keep their insertion order.
  alerts.sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === "danger" ? -1 : 1,
  );

  return alerts;
}

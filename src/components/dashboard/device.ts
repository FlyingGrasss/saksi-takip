import { formatNumber } from "@/lib/format";
import type { DeviceState } from "@/lib/types";

const UNKNOWN = "Bilinmiyor";
const NOT_FITTED = "Parça takılı olmayabilir";
const NOT_SENT = "Cihaz bu bilgiyi göndermedi";

export type DeviceRow = {
  label: string;
  value: string;
  tone: "neutral" | "ok" | "warn" | "danger";
  hint: string | null;
};

export type DeviceView = {
  /** "unknown" when the panel cannot reach the server or the settings. */
  connection: "online" | "offline" | "unknown";
  rows: DeviceRow[];
};

function row(
  label: string,
  value: string | null,
  tone: DeviceRow["tone"],
  missingHint: string,
): DeviceRow {
  return value === null
    ? { label, value: UNKNOWN, tone: "neutral", hint: missingHint }
    : { label, value, tone, hint: null };
}

function wifiRow(rssi: number | null): DeviceRow {
  if (rssi === null) return row("Wi-Fi sinyali", null, "neutral", NOT_SENT);
  const quality = rssi >= -67 ? "İyi" : rssi >= -75 ? "Orta" : "Zayıf";
  const tone = rssi >= -67 ? "ok" : rssi >= -75 ? "neutral" : "warn";
  return row("Wi-Fi sinyali", `${quality} (${rssi} dBm)`, tone, NOT_SENT);
}

function partRow(label: string, ok: boolean | null, good: string, bad: string): DeviceRow {
  return row(label, ok === null ? null : ok ? good : bad, ok ? "ok" : "danger", NOT_FITTED);
}

export function deviceView(
  device: Extract<DeviceState, { status: "ready" }>,
  ageSeconds: number,
  streamLost: boolean,
  /** From the settings, as in the notifications; null when they could not be read. */
  offlineAfterSeconds: number | null,
): DeviceView {
  const connection = streamLost || offlineAfterSeconds === null
    ? "unknown"
    : ageSeconds > offlineAfterSeconds
      ? "offline"
      : "online";
  // Readings can keep coming without a status, so its age is judged separately.
  const statusAge =
    device.statusSeconds === null ? 0 : device.statusSeconds + ageSeconds - device.lastSeenSeconds;
  const isCurrent =
    connection === "online" && offlineAfterSeconds !== null && statusAge <= offlineAfterSeconds;
  const rows = [
    wifiRow(device.wifiRssi),
    partRow("SD kart", device.sdOk, "Çalışıyor", "Hata var"),
    partRow("Su deposu", device.tankOk, "Su yeterli", "Su düşük"),
    row(
      "Gönderilmeyi bekleyen",
      device.pendingSamples === null ? null : `${formatNumber(device.pendingSamples, 0)} ölçüm`,
      "neutral",
      NOT_SENT,
    ),
  ];

  return {
    connection,
    // An old "OK" must not look current, so it also loses its colour.
    rows:
      isCurrent
        ? rows
        : rows.map((item) =>
            item.value === UNKNOWN ? item : { ...item, tone: "neutral", hint: "Son bilinen değer" },
          ),
  };
}

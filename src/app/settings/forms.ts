import type { ExperimentSettingsDto, SettingsUpdatePayload } from "@/lib/settings/contracts";

// Pure conversions. Field names equal payload keys, so server errors land on them.

const decimalInput = (value: string | null) => value?.replace(".", ",") ?? "";

/** 1380 becomes "23:00". */
export function minuteToTime(minute: number): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(minute / 60))}:${two(minute % 60)}`;
}

function timeToMinute(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN;
}

export function settingsFormValues(settings: ExperimentSettingsDto) {
  return {
    startDate: settings.startDate ?? "",
    endDate: settings.endDate ?? "",
    sharedMoistureMinPct: decimalInput(settings.sharedMoistureMinPct),
    sharedMoistureMaxPct: decimalInput(settings.sharedMoistureMaxPct),
    voltageDeltaMv: decimalInput(settings.voltageDeltaMv),
    voltageWindowMinutes: String(settings.voltageWindowMinutes),
    wateringDeficitMl: decimalInput(settings.wateringDeficitMl),
    maxWeighInAgeHours: String(settings.maxWeighInAgeHours),
    offlineAfterSeconds: String(settings.offlineAfterSeconds),
    dailyDueMinute: minuteToTime(settings.dailyDueMinute),
    pumpFlowOverrideMlPerSecond: decimalInput(settings.pumpFlowOverrideMlPerSecond),
    plannedSampleSeconds: String(settings.plannedSampleSeconds),
    plannedDeviceId: settings.plannedDeviceId ?? "",
  };
}

export type SettingsField = keyof ReturnType<typeof settingsFormValues>;

export function settingsFormToPayload(
  form: FormData,
  expectedVersion: number,
): SettingsUpdatePayload {
  const text = (name: SettingsField) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  // NaN turns into null in JSON, which the server rejects as a field error.
  const whole = (name: SettingsField) =>
    /^\d{1,6}$/.test(text(name)) ? Number(text(name)) : Number.NaN;

  return {
    expectedVersion,
    startDate: text("startDate"),
    endDate: text("endDate"),
    sharedMoistureMinPct: text("sharedMoistureMinPct"),
    sharedMoistureMaxPct: text("sharedMoistureMaxPct"),
    voltageDeltaMv: text("voltageDeltaMv"),
    voltageWindowMinutes: whole("voltageWindowMinutes"),
    wateringDeficitMl: text("wateringDeficitMl"),
    maxWeighInAgeHours: whole("maxWeighInAgeHours"),
    offlineAfterSeconds: whole("offlineAfterSeconds"),
    dailyDueMinute: timeToMinute(text("dailyDueMinute")),
    pumpFlowOverrideMlPerSecond: text("pumpFlowOverrideMlPerSecond"),
    plannedSampleSeconds: whole("plannedSampleSeconds"),
    plannedDeviceId: text("plannedDeviceId"),
  };
}

/**
 * The address the device posts to, from the first usable configured origin.
 * The request's Host header is never used, because a visitor controls it.
 */
export function ingestAddress(...origins: (string | undefined)[]): string | null {
  for (const origin of origins) {
    if (!origin || !URL.canParse(origin)) continue;
    const url = new URL(origin);
    if (url.protocol === "https:") return `${url.origin}/api/ingest`;
  }
  return null;
}

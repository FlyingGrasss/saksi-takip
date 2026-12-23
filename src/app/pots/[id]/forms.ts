import type {
  PotDto,
  PotUpdatePayload,
  WeightCreatePayload,
  WeightEntryDto,
  WeightUpdatePayload,
} from "@/lib/experiment/contracts";
import { istanbulToUtc, utcToIstanbulInput } from "@/lib/experiment/numbers";
import { TIME_ZONE } from "@/lib/format";

// Pure conversions between stored values, form fields, request payloads and
// display text. Field names equal payload keys, so server errors land on them.

export const WEIGHTS_HEADING_ID = "tartimlar";

const amountFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });
const weighTimeFormat = new Intl.DateTimeFormat("tr-TR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: TIME_ZONE,
});

export const formatAmount = (value: string | number) => amountFormat.format(Number(value));
export const formatWeighTime = (iso: string) => weighTimeFormat.format(new Date(iso));

/** "1450.5" becomes "1450,5", which parseDecimal reads back unchanged. */
const decimalInput = (value: string | null) => value?.replace(".", ",") ?? "";

export function potFormValues(pot: PotDto) {
  return {
    number: String(pot.number),
    name: pot.name ?? "",
    moistureGroup: pot.moistureGroup ?? "",
    startWeightG: decimalInput(pot.startWeightG),
    targetWeightG: decimalInput(pot.targetWeightG),
    targetMoistureMinPct: decimalInput(pot.targetMoistureMinPct),
    targetMoistureMaxPct: decimalInput(pot.targetMoistureMaxPct),
    soilType: pot.soilType ?? "",
    electrodeSpacingMm: decimalInput(pot.electrodeSpacingMm),
    electrodeBurialDepthMm: decimalInput(pot.electrodeBurialDepthMm),
  };
}

export function weightFormValues(entry: WeightEntryDto | null, now: Date) {
  return {
    grams: decimalInput(entry?.grams ?? null),
    measuredAt: utcToIstanbulInput(entry ? new Date(entry.measuredAt) : now),
    measuredBy: entry?.measuredBy ?? "",
    note: entry?.note ?? "",
  };
}

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export function potFormToPayload(form: FormData, expectedVersion: number): PotUpdatePayload {
  const number = text(form, "number").trim();
  const group = text(form, "moistureGroup");
  return {
    expectedVersion,
    // NaN turns into null in JSON, which the server rejects as a field error.
    number: /^\d{1,3}$/.test(number) ? Number(number) : Number.NaN,
    name: text(form, "name"),
    moistureGroup: group === "LOW" || group === "MEDIUM" || group === "HIGH" ? group : null,
    startWeightG: text(form, "startWeightG"),
    targetWeightG: text(form, "targetWeightG"),
    targetMoistureMinPct: text(form, "targetMoistureMinPct"),
    targetMoistureMaxPct: text(form, "targetMoistureMaxPct"),
    soilType: text(form, "soilType"),
    electrodeSpacingMm: text(form, "electrodeSpacingMm"),
    electrodeBurialDepthMm: text(form, "electrodeBurialDepthMm"),
    removeAsset: form.get("removeAsset") === "on",
  };
}

type WeightFields = Omit<WeightUpdatePayload, "expectedVersion">;

/** Pass the stored entry when correcting one. */
export function weightFormToPayload(
  form: FormData,
  potId: number,
  original: Pick<WeightEntryDto, "measuredAt"> | null = null,
): WeightFields {
  let measuredAt = text(form, "measuredAt");
  // The input has no seconds. Left untouched it must not move the weigh-in,
  // because that could change which entry is the newest.
  if (original && measuredAt === utcToIstanbulInput(new Date(original.measuredAt))) {
    measuredAt += `:${new Date(original.measuredAt).toISOString().slice(17, 19)}`;
  }
  return {
    potId,
    grams: text(form, "grams"),
    measuredAt,
    measuredBy: text(form, "measuredBy"),
    note: text(form, "note"),
  };
}

/** True when the server may have saved the record although no success arrived. */
export function isAmbiguousStatus(status: number): boolean {
  return status === 0 || status === 408 || status >= 500;
}

export function sameWeightFields(a: WeightFields, b: WeightFields): boolean {
  return (
    a.potId === b.potId &&
    a.grams === b.grams &&
    a.measuredAt === b.measuredAt &&
    a.measuredBy === b.measuredBy &&
    (a.note ?? "") === (b.note ?? "")
  );
}

/**
 * An operation id belongs to one content. While an earlier create is
 * unconfirmed, the same content repeats it and other content asks the user.
 */
export function planWeightCreate(
  unconfirmed: WeightCreatePayload | null,
  fields: WeightFields,
  newId: string,
): { action: "send"; payload: WeightCreatePayload } | { action: "ask" } {
  if (!unconfirmed) return { action: "send", payload: { id: newId, ...fields } };
  return sameWeightFields(unconfirmed, fields)
    ? { action: "send", payload: unconfirmed }
    : { action: "ask" };
}

export function describeWeightPayload(payload: WeightFields): string {
  const time = istanbulToUtc(payload.measuredAt);
  return time ? `${payload.grams} g, ${formatWeighTime(time.toISOString())}` : `${payload.grams} g`;
}
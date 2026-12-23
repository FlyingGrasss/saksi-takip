import { formatAmount, formatWeighTime } from "@/app/pots/[id]/forms";
import { istanbulToUtc, parseDecimal, utcToIstanbulInput } from "@/lib/experiment/numbers";
import type { CalibrationDto, WateringDto } from "@/lib/watering/contracts";
import { weightCheck } from "@/lib/watering/flow";

// Pure conversions between stored values, form fields, request payloads and
// display text. Field names equal payload keys, so server errors land on them.

export const WATERINGS_HEADING_ID = "sulama-gecmisi";
export const CALIBRATIONS_HEADING_ID = "debi-denemeleri";

/** Form content as typed; the server converts it. `potId` is NaN until chosen. */
export type WateringFields = {
  potId: number;
  wateredAt: string;
  actualMl: string;
  pumpSeconds: string;
  beforeWeightG: string;
  afterWeightG: string;
  beforeMoisturePct: string;
  afterMoisturePct: string;
  wateredBy: string;
  note: string;
};

export type CalibrationFields = {
  measuredAt: string;
  seconds: string;
  milliliters: string;
  measuredBy: string;
  note: string;
};

/** Newest weigh-in of a pot, offered as the weight before watering. */
export type WeightSuggestion = { grams: string; measuredAt: string };
export type PotOption = { id: number; label: string; suggestion: WeightSuggestion | null };

/** "1450.5" becomes "1450,5", which parseDecimal reads back unchanged. */
export const decimalInput = (value: string | null | undefined) => value?.replace(".", ",") ?? "";

export function wateringFormValues(
  entry: WateringDto | null,
  now: Date,
  pot: PotOption | null = null,
): WateringFields {
  return {
    potId: entry?.potId ?? pot?.id ?? Number.NaN,
    wateredAt: utcToIstanbulInput(entry ? new Date(entry.wateredAt) : now),
    actualMl: decimalInput(entry?.actualMl),
    pumpSeconds: decimalInput(entry?.pumpSeconds),
    // Only a new record gets the suggestion; a stored blank stays blank.
    beforeWeightG: decimalInput(entry ? entry.beforeWeightG : pot?.suggestion?.grams),
    afterWeightG: decimalInput(entry?.afterWeightG),
    beforeMoisturePct: decimalInput(entry?.beforeMoisturePct),
    afterMoisturePct: decimalInput(entry?.afterMoisturePct),
    wateredBy: entry?.wateredBy ?? "",
    note: entry?.note ?? "",
  };
}

export function calibrationFormValues(entry: CalibrationDto | null, now: Date): CalibrationFields {
  return {
    measuredAt: utcToIstanbulInput(entry ? new Date(entry.measuredAt) : now),
    seconds: decimalInput(entry?.seconds),
    milliliters: decimalInput(entry?.milliliters),
    measuredBy: entry?.measuredBy ?? "",
    note: entry?.note ?? "",
  };
}

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

/** The input has no seconds, so an untouched time must keep the stored ones. */
function timeText(form: FormData, name: string, original: string | null): string {
  const value = text(form, name);
  if (original === null || value !== utcToIstanbulInput(new Date(original))) return value;
  return `${value}:${new Date(original).toISOString().slice(17, 19)}`;
}

/** Pass the stored entry when correcting one. */
export function wateringFormToFields(
  form: FormData,
  original: Pick<WateringDto, "wateredAt"> | null = null,
): WateringFields {
  const potId = text(form, "potId");
  return {
    // NaN turns into null in JSON, which the server rejects as a field error.
    potId: /^[1-6]$/.test(potId) ? Number(potId) : Number.NaN,
    wateredAt: timeText(form, "wateredAt", original?.wateredAt ?? null),
    actualMl: text(form, "actualMl"),
    pumpSeconds: text(form, "pumpSeconds"),
    beforeWeightG: text(form, "beforeWeightG"),
    afterWeightG: text(form, "afterWeightG"),
    beforeMoisturePct: text(form, "beforeMoisturePct"),
    afterMoisturePct: text(form, "afterMoisturePct"),
    wateredBy: text(form, "wateredBy"),
    note: text(form, "note"),
  };
}

export function calibrationFormToFields(
  form: FormData,
  original: Pick<CalibrationDto, "measuredAt"> | null = null,
): CalibrationFields {
  return {
    measuredAt: timeText(form, "measuredAt", original?.measuredAt ?? null),
    seconds: text(form, "seconds"),
    milliliters: text(form, "milliliters"),
    measuredBy: text(form, "measuredBy"),
    note: text(form, "note"),
  };
}

/** Compares form content only; an `id` on either side is ignored. */
export function sameFields<F extends object>(stored: F, fields: F): boolean {
  const other = new Map<string, unknown>(Object.entries(stored));
  return Object.entries(fields).every(
    ([key, value]) => key === "id" || Object.is(other.get(key), value),
  );
}

/**
 * An operation id belongs to one content. While an earlier create is
 * unconfirmed, the same content repeats it and other content asks the user.
 */
export function planCreate<F extends object>(
  unconfirmed: (F & { id: string }) | null,
  fields: F,
  newId: string,
): { action: "send"; payload: F & { id: string } } | { action: "ask" } {
  if (!unconfirmed) return { action: "send", payload: { ...fields, id: newId } };
  return sameFields<object>(unconfirmed, fields)
    ? { action: "send", payload: unconfirmed }
    : { action: "ask" };
}

function describe(amount: string, wallTime: string): string {
  const time = istanbulToUtc(wallTime);
  return time ? `${amount}, ${formatWeighTime(time.toISOString())}` : amount;
}

export const describeWatering = (fields: WateringFields) =>
  describe(`${fields.actualMl} mL`, fields.wateredAt);
export const describeCalibration = (fields: CalibrationFields) =>
  describe(`${fields.seconds} sn, ${fields.milliliters} mL`, fields.measuredAt);

const signed = (value: number) => `${value > 0 ? "+" : ""}${formatAmount(value)}`;

/** Shown next to the entered water; neither number is changed. */
export function weightCheckText(
  before: string | null,
  after: string | null,
  actualMl: string | null,
): string | null {
  const check = weightCheck(before, after, actualMl);
  if (!check) return null;
  const gain = `Ağırlık farkı: ${signed(check.gainG)} g`;
  return check.minusActualMl === null || actualMl === null
    ? gain
    : `${gain} · Girilen su: ${formatAmount(actualMl)} mL · Aradaki fark: ${signed(check.minusActualMl)}`;
}

/** Same check while typing; text that is not a number yet counts as missing. */
export function typedWeightCheck(before: string, after: string, actualMl: string): string | null {
  const read = (value: string) => parseDecimal(value, { integerDigits: 7, fractionDigits: 2 });
  return weightCheckText(read(before), read(after), read(actualMl));
}

const flowFormat = new Intl.NumberFormat("tr-TR", { maximumSignificantDigits: 4 });
export const formatFlow = (value: number) => flowFormat.format(value);

export function formatDuration(seconds: number): string {
  if (seconds < 10) return `${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 }).format(seconds)} sn`;
  const whole = Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  if (minutes === 0) return `${rest} sn`;
  return rest === 0 ? `${minutes} dk` : `${minutes} dk ${rest} sn`;
}

const dayFormat = new Intl.DateTimeFormat("tr-TR", { dateStyle: "long", timeZone: "UTC" });
/** `day` is already an Istanbul calendar day, so it must not be shifted again. */
export const formatCalendarDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00.000Z`));

export type WateringQuery = {
  pot: number | null;
  page: number;
  dayPage: number;
  trialPage: number;
};

export function wateringHref(query: WateringQuery): string {
  const params = new URLSearchParams();
  if (query.pot !== null) params.set("saksi", String(query.pot));
  if (query.page > 1) params.set("sayfa", String(query.page));
  if (query.dayPage > 1) params.set("gun", String(query.dayPage));
  if (query.trialPage > 1) params.set("deneme", String(query.trialPage));
  const search = params.toString();
  return search ? `/watering?${search}` : "/watering";
}

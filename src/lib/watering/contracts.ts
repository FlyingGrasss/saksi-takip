import { z } from "zod";
import { istanbulToUtc, parseDecimal, type DecimalOptions } from "@/lib/experiment/numbers";

// Client-safe: shared by forms and route handlers. Keep Prisma and Node out.
// Limits match migrations/20261224000000_watering_device.

/** Postgres text cannot hold NUL, so it must fail here and not as a 500. */
const hasNoNul = (value: string) => !value.includes("\0");
const NUL_MESSAGE = "Geçersiz karakter içeriyor.";

const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Bu alan zorunlu.")
    .max(max, `En fazla ${max} karakter olabilir.`)
    .refine(hasNoNul, NUL_MESSAGE);

/** Blank and missing optional text both become null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `En fazla ${max} karakter olabilir.`)
    .refine(hasNoNul, NUL_MESSAGE)
    .nullish()
    .transform((value) => value || null);

type DecimalRule = DecimalOptions & { positive?: boolean; max?: number };

function readDecimal(value: string, ctx: z.RefinementCtx, rule: DecimalRule): string {
  const parsed = parseDecimal(value, rule);
  let message: string | null = null;
  if (parsed === null) {
    message = `Geçerli bir sayı girin (en fazla ${rule.integerDigits} tam, ${rule.fractionDigits} ondalık basamak).`;
  } else if (rule.positive && Number(parsed) <= 0) {
    message = "Değer sıfırdan büyük olmalı.";
  } else if (rule.max !== undefined && Number(parsed) > rule.max) {
    message = `Değer en fazla ${rule.max} olabilir.`;
  }
  if (parsed === null || message !== null) {
    ctx.addIssue({ code: "custom", message: message ?? "Geçersiz değer." });
    return z.NEVER;
  }
  return parsed;
}

const requiredDecimal = (rule: DecimalRule) =>
  z
    .string()
    .max(64)
    .transform((value, ctx) => {
      if (value.trim()) return readDecimal(value, ctx, rule);
      ctx.addIssue({ code: "custom", message: "Bu alan zorunlu." });
      return z.NEVER;
    });

const optionalDecimal = (rule: DecimalRule) =>
  z
    .string()
    .max(64)
    .nullish()
    .transform((value, ctx) => (value?.trim() ? readDecimal(value, ctx, rule) : null));

/** Millilitres and grams, both DECIMAL(9,2). */
const AMOUNT: DecimalRule = { integerDigits: 7, fractionDigits: 2, positive: true };
const SECONDS: DecimalRule = { integerDigits: 6, fractionDigits: 2, positive: true };
const PERCENT: DecimalRule = { integerDigits: 3, fractionDigits: 2, max: 100 };

const POT_MESSAGE = "Saksı seçin.";
const operationId = z.uuid("Geçersiz işlem kimliği.").toLowerCase();
const expectedVersion = z.int().min(1).max(2_147_483_647);

/** Istanbul wall time from a `datetime-local` input; becomes a UTC ISO string. */
const pastTime = (futureMessage: string) =>
  z.string().transform((value, ctx) => {
    const date = istanbulToUtc(value);
    if (!date) {
      ctx.addIssue({ code: "custom", message: "Geçerli bir tarih ve saat girin." });
      return z.NEVER;
    }
    if (date.getTime() > Date.now() + 5 * 60_000) {
      ctx.addIssue({ code: "custom", message: futureMessage });
      return z.NEVER;
    }
    return date.toISOString();
  });

const wateringFields = {
  potId: z.int(POT_MESSAGE).min(1, POT_MESSAGE).max(6, POT_MESSAGE),
  wateredAt: pastTime("Sulama zamanı gelecekte olamaz."),
  actualMl: requiredDecimal(AMOUNT),
  pumpSeconds: optionalDecimal(SECONDS),
  beforeWeightG: optionalDecimal(AMOUNT),
  afterWeightG: optionalDecimal(AMOUNT),
  beforeMoisturePct: optionalDecimal(PERCENT),
  afterMoisturePct: optionalDecimal(PERCENT),
  wateredBy: requiredText(80),
  note: optionalText(500),
};

export const wateringCreateSchema = z.strictObject({ id: operationId, ...wateringFields });
export const wateringUpdateSchema = z.strictObject({ expectedVersion, ...wateringFields });

const calibrationFields = {
  measuredAt: pastTime("Deneme zamanı gelecekte olamaz."),
  seconds: requiredDecimal(SECONDS),
  milliliters: requiredDecimal(AMOUNT),
  measuredBy: requiredText(80),
  note: optionalText(500),
};

export const calibrationCreateSchema = z.strictObject({ id: operationId, ...calibrationFields });
export const calibrationUpdateSchema = z.strictObject({ expectedVersion, ...calibrationFields });

export type WateringCreateInput = z.output<typeof wateringCreateSchema>;
export type WateringUpdateInput = z.output<typeof wateringUpdateSchema>;
export type CalibrationCreateInput = z.output<typeof calibrationCreateSchema>;
export type CalibrationUpdateInput = z.output<typeof calibrationUpdateSchema>;

/** Decimals are plain strings with a dot, times are UTC ISO strings. */
export type WateringDto = {
  id: string;
  potId: number;
  wateredAt: string;
  actualMl: string;
  pumpSeconds: string | null;
  beforeWeightG: string | null;
  afterWeightG: string | null;
  beforeMoisturePct: string | null;
  afterMoisturePct: string | null;
  wateredBy: string;
  note: string | null;
  version: number;
};

export type CalibrationDto = {
  id: string;
  measuredAt: string;
  seconds: string;
  milliliters: string;
  measuredBy: string;
  note: string | null;
  version: number;
};

import { z } from "zod";
import { istanbulToUtc, parseDecimal, type DecimalOptions } from "@/lib/experiment/numbers";

// Client-safe: shared by forms and route handlers. Keep Prisma and Node out.
// Limits match the checks on calibration_trials. Pump trials are not here: they
// stay in lib/watering.

export const CALIBRATION_KINDS = [
  "SOIL_MOISTURE",
  "SOIL_WATER_HOLDING",
  "FILTER_CONTROL",
  "ADS1115_MULTIMETER",
] as const;
export type CalibrationKind = (typeof CALIBRATION_KINDS)[number];

/** Dry soil in every water holding trial, grams. Fixed by the protocol. */
export const DRY_SOIL_G = 100;
export const ADS_CHANNELS = [1, 2, 3, 4, 5, 6] as const;
const MAX_ADC_COUNT = 4095;

/** Postgres text cannot hold NUL, so it must fail here and not as a 500. */
const hasNoNul = (value: string) => !value.includes("\0");
const NUL_MESSAGE = "Geçersiz karakter içeriyor.";
const tooLong = (max: number) => `En fazla ${max} karakter olabilir.`;

/** Runs of spaces become one, so "Seri  1" and "Seri 1" stay comparable. */
const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .overwrite((value) => value.replace(/\s+/g, " "))
    .min(1, "Bu alan zorunlu.")
    .max(max, tooLong(max))
    .refine(hasNoNul, NUL_MESSAGE);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, tooLong(max))
    .refine(hasNoNul, NUL_MESSAGE)
    .nullish()
    .transform((value) => value || null);

const decimal = (rule: DecimalOptions, min?: { value: number; message: string }) =>
  z
    .string()
    .max(64, tooLong(64))
    .transform((value, ctx) => {
      const parsed = parseDecimal(value, rule);
      if (parsed !== null && (min === undefined || Number(parsed) >= min.value)) return parsed;
      ctx.addIssue({
        code: "custom",
        message: !value.trim()
          ? "Bu alan zorunlu."
          : parsed !== null && min
            ? min.message
            : `Geçerli bir sayı girin (en fazla ${rule.integerDigits} tam, ${rule.fractionDigits} ondalık basamak).`,
      });
      return z.NEVER;
    });

const adcCount = z
  .string()
  .max(64, tooLong(64))
  .transform((value, ctx) => {
    const text = value.trim();
    if (/^\d{1,4}$/.test(text) && Number(text) <= MAX_ADC_COUNT) return Number(text);
    ctx.addIssue({
      code: "custom",
      message: text ? `0 ile ${MAX_ADC_COUNT} arasında tam sayı girin.` : "Bu alan zorunlu.",
    });
    return z.NEVER;
  });

const pastTime = z.string().transform((value, ctx) => {
  const date = istanbulToUtc(value);
  if (date && date.getTime() <= Date.now() + 5 * 60_000) return date.toISOString();
  ctx.addIssue({
    code: "custom",
    message: date ? "Deneme zamanı gelecekte olamaz." : "Geçerli bir tarih ve saat girin.",
  });
  return z.NEVER;
});

const MILLIVOLTS: DecimalOptions = { integerDigits: 6, fractionDigits: 2 };
const FILTER_VALUE: DecimalOptions = { integerDigits: 10, fractionDigits: 6, allowNegative: true };
const CHANNEL_MESSAGE = "Kanal seçin.";

const commonFields = {
  seriesLabel: requiredText(80),
  measuredAt: pastTime,
  measuredBy: requiredText(80),
  note: optionalText(500),
};

/** One strict object per kind, so a value of another kind is rejected. */
function trialSchema<K extends z.ZodRawShape>(key: K) {
  return z.discriminatedUnion("kind", [
    z
      .strictObject({
        ...key,
        ...commonFields,
        kind: z.literal("SOIL_MOISTURE"),
        dryAdcCount: adcCount,
        wetAdcCount: adcCount,
      })
      .refine(
        (trial) => {
          const { dryAdcCount, wetAdcCount } = trial as { dryAdcCount: number; wetAdcCount: number };
          return dryAdcCount > wetAdcCount;
        },
        { path: ["dryAdcCount"], message: "Kuru değer ıslak değerden büyük olmalı." },
      ),
    z.strictObject({
      ...key,
      ...commonFields,
      kind: z.literal("SOIL_WATER_HOLDING"),
      drainedWetSoilG: decimal(
        { integerDigits: 7, fractionDigits: 2 },
        { value: DRY_SOIL_G, message: `Islak toprak ${DRY_SOIL_G} g kuru topraktan hafif olamaz.` },
      ),
    }),
    z.strictObject({
      ...key,
      ...commonFields,
      kind: z.literal("FILTER_CONTROL"),
      filterMetric: requiredText(48),
      filterUnit: requiredText(24),
      filterBefore: decimal(FILTER_VALUE),
      filterAfter: decimal(FILTER_VALUE),
    }),
    z.strictObject({
      ...key,
      ...commonFields,
      kind: z.literal("ADS1115_MULTIMETER"),
      adsChannel: z.int(CHANNEL_MESSAGE).min(1, CHANNEL_MESSAGE).max(6, CHANNEL_MESSAGE),
      adsMv: decimal(MILLIVOLTS),
      multimeterMv: decimal(MILLIVOLTS),
    }),
  ]);
}

export const trialCreateSchema = trialSchema({
  id: z.uuid("Geçersiz işlem kimliği.").toLowerCase(),
});
/** `kind` names the record type and cannot be changed. */
export const trialUpdateSchema = trialSchema({
  expectedVersion: z.int().min(1).max(2_147_483_647),
});

export type TrialCreateInput = z.output<typeof trialCreateSchema>;
export type TrialUpdateInput = z.output<typeof trialUpdateSchema>;

/** Decimals are plain strings with a dot, times are UTC ISO strings. */
export type CalibrationTrialDto = {
  id: string;
  seriesLabel: string;
  measuredAt: string;
  measuredBy: string;
  note: string | null;
  version: number;
} & (
  | { kind: "SOIL_MOISTURE"; dryAdcCount: number; wetAdcCount: number }
  | { kind: "SOIL_WATER_HOLDING"; drainedWetSoilG: string }
  | {
      kind: "FILTER_CONTROL";
      filterMetric: string;
      filterUnit: string;
      filterBefore: string;
      filterAfter: string;
    }
  | { kind: "ADS1115_MULTIMETER"; adsChannel: number; adsMv: string; multimeterMv: string }
);

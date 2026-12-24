import { z } from "zod";
import { isCalendarDate, parseDecimal } from "@/lib/experiment/numbers";

// Client-safe. Limits match the checks on "experiment_settings".
// Null means "not set": no scientific threshold is ever filled in for the team.

export type ExperimentSettingsDto = {
  /** Istanbul calendar days, YYYY-MM-DD. The end date is the last day. */
  startDate: string | null;
  endDate: string | null;
  /** Range for the one shared probe, never for a pot. */
  sharedMoistureMinPct: string | null;
  sharedMoistureMaxPct: string | null;
  voltageDeltaMv: string | null;
  voltageWindowMinutes: number;
  wateringDeficitMl: string;
  maxWeighInAgeHours: number;
  offlineAfterSeconds: number;
  /** Minute of the Istanbul day; 1380 is 23:00. */
  dailyDueMinute: number;
  /** Only for the estimated pump time; see resolvePumpEstimate. */
  pumpFlowOverrideMlPerSecond: string | null;
  /** Plans only: the firmware decides the real values. */
  plannedSampleSeconds: number;
  plannedDeviceId: string | null;
  version: number;
};

const optionalDay = z
  .string()
  .trim()
  .nullish()
  .transform((value) => value || null)
  .refine((value) => value === null || isCalendarDate(value), "Geçerli bir tarih girin.");

type DecimalRule = { integerDigits: number; fractionDigits: number; max?: number; positive?: boolean };

const optionalDecimal = (rule: DecimalRule) =>
  z
    .string()
    .max(64)
    .nullish()
    .transform((value, ctx) => {
      if (!value?.trim()) return null;
      const parsed = parseDecimal(value, rule);
      let message: string | null = null;
      if (parsed === null) {
        message = `Geçerli bir sayı girin (en fazla ${rule.fractionDigits} ondalık basamak).`;
      } else if (rule.positive && Number(parsed) <= 0) {
        message = "Değer sıfırdan büyük olmalı.";
      } else if (rule.max !== undefined && Number(parsed) > rule.max) {
        message = `Değer en fazla ${rule.max} olabilir.`;
      }
      if (message) {
        ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      }
      return parsed;
    });

const wholeNumber = (min: number, max: number) => {
  const message = `${min} ile ${max} arasında bir tam sayı girin.`;
  return z.int(message).min(min, message).max(max, message);
};

const PERCENT: DecimalRule = { integerDigits: 3, fractionDigits: 2, max: 100 };
const DUE_MESSAGE = "Geçerli bir saat girin.";

export const settingsUpdateSchema = z
  .strictObject({
    expectedVersion: z.int().min(1).max(2_147_483_647),
    startDate: optionalDay,
    endDate: optionalDay,
    sharedMoistureMinPct: optionalDecimal(PERCENT),
    sharedMoistureMaxPct: optionalDecimal(PERCENT),
    voltageDeltaMv: optionalDecimal({ integerDigits: 6, fractionDigits: 2, positive: true }),
    voltageWindowMinutes: wholeNumber(1, 60),
    wateringDeficitMl: optionalDecimal({ integerDigits: 7, fractionDigits: 2 }).refine(
      (value) => value !== null,
      "Bu alan zorunlu.",
    ),
    maxWeighInAgeHours: wholeNumber(1, 168),
    offlineAfterSeconds: wholeNumber(30, 3600),
    dailyDueMinute: z.int(DUE_MESSAGE).min(0, DUE_MESSAGE).max(1439, DUE_MESSAGE),
    pumpFlowOverrideMlPerSecond: optionalDecimal({
      integerDigits: 6,
      fractionDigits: 3,
      positive: true,
    }),
    plannedSampleSeconds: wholeNumber(5, 3600),
    // The column takes 64 characters, but the firmware does not compile above 35.
    plannedDeviceId: z
      .string()
      .trim()
      .max(35, "En fazla 35 karakter olabilir.")
      .nullish()
      .transform((value) => value || null)
      .refine(
        (value) => value === null || /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value),
        "Harf veya rakamla başlayın; yalnızca İngilizce harf, rakam ve . _ : - kullanın.",
      ),
  })
  .superRefine((settings, ctx) => {
    const { startDate, endDate, sharedMoistureMinPct: min, sharedMoistureMaxPct: max } = settings;
    if (startDate && endDate && endDate < startDate) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "Bitiş tarihi başlangıçtan önce olamaz.",
      });
    }
    if ((min === null) !== (max === null)) {
      ctx.addIssue({
        code: "custom",
        path: [min === null ? "sharedMoistureMinPct" : "sharedMoistureMaxPct"],
        message: "Alt ve üst sınırı birlikte girin.",
      });
    } else if (min !== null && max !== null && Number(min) > Number(max)) {
      ctx.addIssue({
        code: "custom",
        path: ["sharedMoistureMaxPct"],
        message: "Üst sınır alt sınırdan küçük olamaz.",
      });
    }
  });

export type SettingsUpdatePayload = z.input<typeof settingsUpdateSchema>;
export type SettingsUpdateInput = z.output<typeof settingsUpdateSchema>;

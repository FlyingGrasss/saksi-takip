import { z } from "zod";
import { istanbulDay } from "@/lib/experiment/calendar";
import { isCalendarDate, parseDecimal, type DecimalOptions } from "@/lib/experiment/numbers";

// Client-safe: shared by forms and route handlers. Keep Prisma and Node out.
// Limits match migrations/20261224010000_experiment_operations.

/** Names only: neither position is assumed to be the positive one. */
export const ELECTRODE_POSITIONS = ["A", "B"] as const;
export type ElectrodePosition = (typeof ELECTRODE_POSITIONS)[number];

const LENGTH_MM: DecimalOptions = { integerDigits: 6, fractionDigits: 2 };
const AREA_MM2: DecimalOptions = { integerDigits: 9, fractionDigits: 3 };
const MASS_G: DecimalOptions = { integerDigits: 6, fractionDigits: 4 };

/** Postgres text cannot hold NUL, so it must fail here and not as a 500. */
const cleanText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `En fazla ${max} karakter olabilir.`)
    .refine((value) => !value.includes("\0"), "Geçersiz karakter içeriyor.");

function readPositive(value: string, ctx: z.RefinementCtx, rule: DecimalOptions): string {
  const parsed = parseDecimal(value, rule);
  if (parsed !== null && Number(parsed) > 0) return parsed;
  ctx.addIssue({
    code: "custom",
    message:
      parsed === null
        ? `Geçerli bir sayı girin (en fazla ${rule.integerDigits} tam, ${rule.fractionDigits} ondalık basamak).`
        : "Değer sıfırdan büyük olmalı.",
  });
  return z.NEVER;
}

const requiredPositive = (rule: DecimalOptions) =>
  z
    .string()
    .max(64)
    .transform((value, ctx) => {
      if (value.trim()) return readPositive(value, ctx, rule);
      ctx.addIssue({ code: "custom", message: "Bu alan zorunlu." });
      return z.NEVER;
    });

const optionalPositive = (rule: DecimalOptions) =>
  z
    .string()
    .max(64)
    .nullish()
    .transform((value, ctx) => (value?.trim() ? readPositive(value, ctx, rule) : null));

/** These are records of finished work, so a day after today is a typing error. */
const pastDay = z
  .string()
  .refine(isCalendarDate, { error: "Geçerli bir tarih girin.", abort: true })
  .refine((day) => day <= istanbulDay(new Date()), "Tarih gelecekte olamaz.");

const POT_MESSAGE = "Saksı seçin.";
const operationId = z.uuid("Geçersiz işlem kimliği.").toLowerCase();
const version = z.int().min(1).max(2_147_483_647);

const fields = {
  potId: z.int(POT_MESSAGE).min(1, POT_MESSAGE).max(6, POT_MESSAGE),
  position: z.enum(ELECTRODE_POSITIONS, "Konum seçin."),
  material: cleanText(80).min(1, "Bu alan zorunlu."),
  lengthMm: requiredPositive(LENGTH_MM),
  widthMm: optionalPositive(LENGTH_MM),
  thicknessMm: optionalPositive(LENGTH_MM),
  diameterMm: optionalPositive(LENGTH_MM),
  contactAreaMm2: optionalPositive(AREA_MM2),
  startMassG: requiredPositive(MASS_G),
  endMassG: optionalPositive(MASS_G),
  oxidationNote: cleanText(1000)
    .nullish()
    .transform((value) => value || null),
  fittedOn: pastDay,
  replacedOn: z.preprocess((value) => value || null, pastDay.nullable()),
};

function checkDates(
  value: { fittedOn: string; replacedOn: string | null },
  ctx: z.RefinementCtx,
): void {
  if (value.replacedOn !== null && value.replacedOn < value.fittedOn) {
    ctx.addIssue({
      code: "custom",
      path: ["replacedOn"],
      message: "Değiştirilme tarihi takılma tarihinden önce olamaz.",
    });
  }
}

/**
 * With `replacesId` the create also closes that electrode on `fittedOn`. A blank
 * `previousEndMassG` keeps the end mass it already has.
 */
export const electrodeCreateSchema = z
  .strictObject({
    id: operationId,
    ...fields,
    replacesId: operationId.optional(),
    replacesVersion: version.optional(),
    previousEndMassG: optionalPositive(MASS_G),
  })
  .superRefine((value, ctx) => {
    checkDates(value, ctx);
    const replacing = value.replacesId !== undefined;
    if (
      replacing !== (value.replacesVersion !== undefined) ||
      (!replacing && value.previousEndMassG !== null)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["replacesId"],
        message: "Değiştirilen elektrot bilgisi eksik.",
      });
    }
  });

export const electrodeUpdateSchema = z
  .strictObject({ expectedVersion: version, ...fields })
  .superRefine(checkDates);

export type ElectrodeCreateInput = z.output<typeof electrodeCreateSchema>;
export type ElectrodeUpdateInput = z.output<typeof electrodeUpdateSchema>;

/** Decimals are plain strings with a dot, days are YYYY-MM-DD. */
export type ElectrodeDto = {
  id: string;
  potId: number;
  position: ElectrodePosition;
  material: string;
  lengthMm: string;
  widthMm: string | null;
  thicknessMm: string | null;
  diameterMm: string | null;
  contactAreaMm2: string | null;
  startMassG: string;
  endMassG: string | null;
  oxidationNote: string | null;
  fittedOn: string;
  /** Null while the electrode is fitted. */
  replacedOn: string | null;
  photos: { id: string; photoSlot: number | null }[];
  version: number;
};

export type MassLoss = {
  /** Start minus end; negative when the electrode got heavier. */
  grams: number;
  /** Share of the start mass, with the same sign. */
  percent: number;
};

/** Null until an end mass is entered. */
export function massLoss(
  electrode: Pick<ElectrodeDto, "startMassG" | "endMassG">,
): MassLoss | null {
  if (electrode.endMassG === null) return null;
  // Whole tenths of a milligram, so 5.3 - 5.1 is exactly 0.2.
  const start = Math.round(Number(electrode.startMassG) * 10_000);
  const loss = start - Math.round(Number(electrode.endMassG) * 10_000);
  return { grams: loss / 10_000, percent: (loss / start) * 100 };
}

export type AreaSuggestion = {
  /** Typed form, with a decimal comma. */
  value: string;
  formula: string;
};

/**
 * Surface from the typed dimensions, assuming that all of the electrode touches
 * the soil. Null when the shape is unclear: no width or diameter, or both.
 */
export function suggestContactArea(typed: {
  lengthMm: string;
  widthMm: string;
  thicknessMm: string;
  diameterMm: string;
}): AreaSuggestion | null {
  const read = (value: string) => {
    const parsed = parseDecimal(value, LENGTH_MM);
    return parsed === null ? null : Number(parsed) || null;
  };
  // Half-typed text must not silently drop a side from the formula.
  if (Object.values(typed).some((value) => value.trim() && read(value) === null)) return null;

  const length = read(typed.lengthMm);
  const width = read(typed.widthMm);
  const thickness = read(typed.thicknessMm);
  const diameter = read(typed.diameterMm);
  if (length === null || (width === null) === (diameter === null)) return null;

  let area: number;
  let formula: string;
  if (diameter !== null) {
    area = Math.PI * diameter * length;
    formula = "π × çap × uzunluk (yan yüzey)";
  } else if (width !== null && thickness !== null) {
    area = 2 * (length * width + length * thickness + width * thickness);
    formula = "2 × (uzunluk × genişlik + uzunluk × kalınlık + genişlik × kalınlık)";
  } else {
    area = 2 * length * (width ?? 0);
    formula = "2 × uzunluk × genişlik (iki geniş yüz)";
  }
  const value = parseDecimal(area.toFixed(3), AREA_MM2);
  return value === null || Number(value) <= 0 ? null : { value: value.replace(".", ","), formula };
}

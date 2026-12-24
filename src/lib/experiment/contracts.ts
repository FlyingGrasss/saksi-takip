import { z } from "zod";
import { isCalendarDate, istanbulToUtc, parseDecimal, type DecimalOptions } from "./numbers";

// Client-safe: shared by forms and route handlers. Keep Prisma and Node out.

export const MOISTURE_GROUPS = ["LOW", "MEDIUM", "HIGH"] as const;
export type MoistureGroup = (typeof MOISTURE_GROUPS)[number];

export const MOISTURE_GROUP_LABELS: Record<MoistureGroup, string> = {
  LOW: "Düşük nem",
  MEDIUM: "Orta nem",
  HIGH: "Yüksek nem",
};

export const COMMON_SAMPLE_LABEL = "Ortak numune";

/** "main" holds what the team's laboratory reports; forms and tables show it first. */
export type LabParameterGroup = "main" | "general" | "nutrient" | "water";

export const LAB_GROUP_LABELS: Record<LabParameterGroup, string> = {
  main: "Temel analizler",
  general: "Genel özellikler",
  nutrient: "Besin elementleri",
  water: "Su ve yoğunluk",
};

export type LabParameterMeta = {
  key: string;
  label: string;
  group: LabParameterGroup;
  /** Input shown by default; other parameters may still hold text such as "<0,5". */
  input: "number" | "text";
  /** Suggestions only, the first one is the default. */
  units: readonly string[];
};

export const LAB_PARAMETERS = [
  { key: "texture_class", label: "Bünye sınıfı", group: "main", input: "text", units: [] },
  { key: "sand", label: "Kum", group: "main", input: "number", units: ["%"] },
  { key: "silt", label: "Silt", group: "main", input: "number", units: ["%"] },
  { key: "clay", label: "Kil", group: "main", input: "number", units: ["%"] },
  { key: "organic_matter", label: "Organik madde", group: "main", input: "number", units: ["%", "g/kg"] },
  { key: "ph", label: "pH", group: "main", input: "number", units: ["pH"] },
  { key: "ec", label: "Tuz (elektriksel iletkenlik, EC)", group: "main", input: "number", units: ["dS/m", "mS/cm", "µS/cm"] },
  { key: "lime", label: "Kireç (CaCO₃)", group: "main", input: "number", units: ["%", "g/kg"] },
  { key: "organic_carbon", label: "Organik karbon", group: "general", input: "number", units: ["%", "g/kg"] },
  { key: "salinity", label: "Tuzluluk", group: "general", input: "number", units: ["%", "dS/m"] },
  { key: "n", label: "Azot (N)", group: "nutrient", input: "number", units: ["%", "mg/kg"] },
  { key: "p", label: "Fosfor (P)", group: "nutrient", input: "number", units: ["mg/kg", "kg/da"] },
  { key: "k", label: "Potasyum (K)", group: "nutrient", input: "number", units: ["mg/kg", "kg/da"] },
  { key: "ca", label: "Kalsiyum (Ca)", group: "nutrient", input: "number", units: ["mg/kg"] },
  { key: "mg", label: "Magnezyum (Mg)", group: "nutrient", input: "number", units: ["mg/kg"] },
  { key: "fe", label: "Demir (Fe)", group: "nutrient", input: "number", units: ["mg/kg"] },
  { key: "cu", label: "Bakır (Cu)", group: "nutrient", input: "number", units: ["mg/kg"] },
  { key: "zn", label: "Çinko (Zn)", group: "nutrient", input: "number", units: ["mg/kg"] },
  { key: "mn", label: "Mangan (Mn)", group: "nutrient", input: "number", units: ["mg/kg"] },
  { key: "field_capacity", label: "Tarla kapasitesi", group: "water", input: "number", units: ["%"] },
  { key: "wilting_point", label: "Solma noktası", group: "water", input: "number", units: ["%"] },
  { key: "bulk_density", label: "Hacim ağırlığı", group: "water", input: "number", units: ["g/cm³"] },
] as const satisfies readonly LabParameterMeta[];

export type StandardLabKey = (typeof LAB_PARAMETERS)[number]["key"];

export const CUSTOM_KEY_PREFIX = "custom:";
export const MAX_LAB_PARAMETERS = 60;

const parameterMeta = new Map<string, LabParameterMeta>(
  LAB_PARAMETERS.map((parameter) => [parameter.key, parameter]),
);

export function labParameterMeta(key: string): LabParameterMeta | null {
  return parameterMeta.get(key) ?? null;
}

export function labParameterLabel(parameter: { key: string; customLabel: string | null }) {
  return parameter.customLabel ?? parameterMeta.get(parameter.key)?.label ?? parameter.key;
}

/** New key for a user-defined parameter; keep the stored key when editing it. */
export function createCustomKey() {
  return `${CUSTOM_KEY_PREFIX}${crypto.randomUUID()}`;
}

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
  if (parsed === null) {
    ctx.addIssue({
      code: "custom",
      message: `Geçerli bir sayı girin (en fazla ${rule.fractionDigits} ondalık basamak).`,
    });
    return z.NEVER;
  }
  if (rule.positive && Number(parsed) <= 0) {
    ctx.addIssue({ code: "custom", message: "Değer sıfırdan büyük olmalı." });
    return z.NEVER;
  }
  if (rule.max !== undefined && Number(parsed) > rule.max) {
    ctx.addIssue({ code: "custom", message: `Değer en fazla ${rule.max} olabilir.` });
    return z.NEVER;
  }
  return parsed;
}

const requiredDecimal = (rule: DecimalRule) =>
  z
    .string()
    .max(64)
    .transform((value, ctx) => readDecimal(value, ctx, rule));

const optionalDecimal = (rule: DecimalRule) =>
  z
    .string()
    .max(64)
    .nullish()
    .transform((value, ctx) => (value?.trim() ? readDecimal(value, ctx, rule) : null));

const WEIGHT: DecimalRule = { integerDigits: 7, fractionDigits: 2, positive: true };
const LENGTH_MM: DecimalRule = { integerDigits: 6, fractionDigits: 2, positive: true };
const PERCENT: DecimalRule = { integerDigits: 3, fractionDigits: 2, max: 100 };
const LAB_VALUE: DecimalOptions = { integerDigits: 12, fractionDigits: 8 };

const operationId = z.uuid("Geçersiz işlem kimliği.").toLowerCase();
const potId = z.int().min(1).max(6);
const expectedVersion = z.int().min(1).max(2_147_483_647);

const weightFields = {
  potId,
  grams: requiredDecimal(WEIGHT),
  /** Istanbul wall time from a `datetime-local` input; becomes a UTC ISO string. */
  measuredAt: z.string().transform((value, ctx) => {
    const date = istanbulToUtc(value);
    if (!date) {
      ctx.addIssue({ code: "custom", message: "Geçerli bir tarih ve saat girin." });
      return z.NEVER;
    }
    if (date.getTime() > Date.now() + 5 * 60_000) {
      ctx.addIssue({ code: "custom", message: "Tartım zamanı gelecekte olamaz." });
      return z.NEVER;
    }
    return date.toISOString();
  }),
  measuredBy: requiredText(80),
  note: optionalText(500),
};

export const weightCreateSchema = z.strictObject({ id: operationId, ...weightFields });
export const weightUpdateSchema = z.strictObject({ expectedVersion, ...weightFields });

export const labParameterSchema = z
  .strictObject({
    key: z.string().max(96),
    customLabel: optionalText(80),
    numericValue: z.string().max(64).nullish(),
    textValue: optionalText(120),
    unit: optionalText(32),
    method: requiredText(160),
  })
  .transform((input, ctx) => {
    const fail = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });

    const isCustom = /^custom:[a-z0-9_-]{1,80}$/.test(input.key);
    if (!isCustom && !parameterMeta.has(input.key)) fail("key", "Bilinmeyen parametre.");
    if (isCustom && !input.customLabel) fail("customLabel", "Parametre adı zorunlu.");
    if (!isCustom && input.customLabel) fail("customLabel", "Bu parametrenin adı değiştirilemez.");

    let numericValue: string | null = null;
    if (input.numericValue?.trim()) {
      numericValue = parseDecimal(input.numericValue, { ...LAB_VALUE, allowNegative: isCustom });
      if (numericValue === null) {
        fail("numericValue", "Geçerli bir sayı girin (en fazla 8 ondalık basamak).");
      } else if (input.key === "ph" && Number(numericValue) > 14) {
        fail("numericValue", "pH 0 ile 14 arasında olmalı.");
      }
      if (input.textValue) fail("textValue", "Sayı ya da metin girin, ikisini birden değil.");
      if (input.key === "texture_class") fail("numericValue", "Bünye sınıfı metin olmalı.");
      if (!input.unit) fail("unit", "Sayısal değer için birim zorunlu.");
    } else if (!input.textValue) {
      fail(input.key === "texture_class" ? "textValue" : "numericValue", "Bir değer girin.");
    }

    return { ...input, numericValue };
  });

const labFields = {
  /** Null means the sample is common to all pots. */
  potId: potId.nullable(),
  laboratoryName: requiredText(120),
  analysisDate: z.string().refine(isCalendarDate, "Geçerli bir tarih girin."),
  parameters: z
    .array(labParameterSchema)
    .max(MAX_LAB_PARAMETERS, `En fazla ${MAX_LAB_PARAMETERS} parametre eklenebilir.`)
    .refine(
      (parameters) => new Set(parameters.map((item) => item.key)).size === parameters.length,
      "Aynı parametre birden fazla kez eklenemez.",
    ),
};

export const labCreateSchema = z.strictObject({ id: operationId, ...labFields });
export const labUpdateSchema = z.strictObject({
  expectedVersion,
  ...labFields,
  /** Ignored when a new file is sent, because that replaces the old one. */
  removeAsset: z.boolean().default(false),
});

export const potUpdateSchema = z
  .strictObject({
    expectedVersion,
    number: z.int().min(1).max(999),
    name: optionalText(80),
    moistureGroup: z.enum(MOISTURE_GROUPS).nullable(),
    startWeightG: optionalDecimal(WEIGHT),
    targetWeightG: optionalDecimal(WEIGHT),
    targetMoistureMinPct: optionalDecimal(PERCENT),
    targetMoistureMaxPct: optionalDecimal(PERCENT),
    soilType: optionalText(120),
    electrodeSpacingMm: optionalDecimal(LENGTH_MM),
    electrodeBurialDepthMm: optionalDecimal(LENGTH_MM),
    removeAsset: z.boolean().default(false),
  })
  .superRefine((pot, ctx) => {
    const { targetMoistureMinPct: min, targetMoistureMaxPct: max } = pot;
    if ((min === null) !== (max === null)) {
      ctx.addIssue({
        code: "custom",
        path: [min === null ? "targetMoistureMinPct" : "targetMoistureMaxPct"],
        message: "Hedef nemin alt ve üst sınırını birlikte girin.",
      });
    } else if (min !== null && max !== null && Number(min) > Number(max)) {
      ctx.addIssue({
        code: "custom",
        path: ["targetMoistureMaxPct"],
        message: "Üst sınır alt sınırdan küçük olamaz.",
      });
    }
  });

export const deleteSchema = z.strictObject({ expectedVersion });

/** `*Payload` is what a form sends, `*Input` is the validated server value. */
export type WeightCreatePayload = z.input<typeof weightCreateSchema>;
export type WeightCreateInput = z.output<typeof weightCreateSchema>;
export type WeightUpdatePayload = z.input<typeof weightUpdateSchema>;
export type WeightUpdateInput = z.output<typeof weightUpdateSchema>;
export type LabParameterPayload = z.input<typeof labParameterSchema>;
export type LabParameterInput = z.output<typeof labParameterSchema>;
export type LabCreatePayload = z.input<typeof labCreateSchema>;
export type LabCreateInput = z.output<typeof labCreateSchema>;
export type LabUpdatePayload = z.input<typeof labUpdateSchema>;
export type LabUpdateInput = z.output<typeof labUpdateSchema>;
export type PotUpdatePayload = z.input<typeof potUpdateSchema>;
export type PotUpdateInput = z.output<typeof potUpdateSchema>;

// Decimals travel as plain "." strings, timestamps as UTC ISO strings.

export type AssetDto = { id: string; mime: "PDF" | "JPEG" | "PNG" | "WEBP" };

export type PotDto = {
  id: number;
  number: number;
  name: string | null;
  moistureGroup: MoistureGroup | null;
  startWeightG: string | null;
  targetWeightG: string | null;
  targetMoistureMinPct: string | null;
  targetMoistureMaxPct: string | null;
  soilType: string | null;
  electrodeSpacingMm: string | null;
  electrodeBurialDepthMm: string | null;
  asset: AssetDto | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type WeightEntryDto = {
  id: string;
  potId: number;
  grams: string;
  measuredAt: string;
  measuredBy: string;
  note: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type LabParameterDto = {
  key: string;
  customLabel: string | null;
  numericValue: string | null;
  textValue: string | null;
  unit: string | null;
  method: string;
};

export type LabResultDto = {
  id: string;
  potId: number | null;
  laboratoryName: string;
  /** YYYY-MM-DD */
  analysisDate: string;
  parameters: LabParameterDto[];
  asset: AssetDto | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export function assetUrl(asset: Pick<AssetDto, "id">) {
  return `/api/experiment-assets/${asset.id}`;
}

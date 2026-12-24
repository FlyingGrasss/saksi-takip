import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { TIME_ZONE } from "@/lib/format";
import { LAB_PARAMETERS, MOISTURE_GROUP_LABELS, labParameterMeta } from "./contracts";

// Server only. The public, append-only history of edits and deletes. Nothing a
// person typed as text is copied here, because it could hold a name: such a
// field only appears as changed. Numbers, times, fixed choices and standard
// lab units are kept. File bytes never reach a snapshot either.

type Tx = Prisma.TransactionClient;

/** Same members as the Prisma enums. */
export type CorrectionAction = "UPDATE" | "DELETE";
export type CorrectionEntity =
  | "POT"
  | "LAB_RESULT"
  | "WEIGHT_ENTRY"
  | "WATERING"
  | "PUMP_CALIBRATION"
  | "SETTINGS"
  | "CALIBRATION_TRIAL"
  | "ELECTRODE"
  | "JOURNAL_ENTRY"
  | "JOURNAL_TASK";

/** A stored row or the new values of one: Decimal, Date and strings may be mixed. */
export type AuditValues = Record<string, unknown>;

type Field = {
  label: string;
  /** "private" is for every free-typed text: only the fact that it changed is kept. */
  kind?: "private" | "time" | "day" | "file" | "photos" | "parameters";
  unit?: string;
  choices?: Record<string, string>;
};

const field = (label: string, unit?: string): Field => ({ label, unit });
const time = (label: string): Field => ({ label, kind: "time" });
const day = (label: string): Field => ({ label, kind: "day" });
const hidden = (label: string): Field => ({ label, kind: "private" });
const choice = (label: string, choices: Record<string, string>): Field => ({ label, choices });

const pot = field("Saksı kanalı");
const photos: Field = { label: "Fotoğraflar", kind: "photos" };

/** Keys are Prisma field names. A field missing here is treated as private. */
const FIELDS: Record<CorrectionEntity, Record<string, Field>> = {
  POT: {
    number: field("Saksı numarası"),
    name: hidden("Ad"),
    moistureGroup: choice("Deney grubu", MOISTURE_GROUP_LABELS),
    startWeightG: field("Başlangıç ağırlığı", "g"),
    targetWeightG: field("Hedef ağırlık", "g"),
    targetMoistureMinPct: field("Hedef nem alt sınırı", "%"),
    targetMoistureMaxPct: field("Hedef nem üst sınırı", "%"),
    soilType: hidden("Toprak türü"),
    electrodeSpacingMm: field("Elektrot aralığı", "mm"),
    electrodeBurialDepthMm: field("Gömme derinliği", "mm"),
    asset: { label: "Fotoğraf", kind: "file" },
  },
  LAB_RESULT: {
    potId: pot,
    laboratoryName: hidden("Laboratuvar adı"),
    analysisDate: day("Analiz tarihi"),
    parameters: { label: "Parametreler", kind: "parameters" },
    asset: { label: "PDF raporu", kind: "file" },
  },
  WEIGHT_ENTRY: {
    potId: pot,
    grams: field("Ağırlık", "g"),
    measuredAt: time("Tartım zamanı"),
    measuredBy: hidden("Tartan kişi"),
    note: hidden("Not"),
  },
  WATERING: {
    potId: pot,
    wateredAt: time("Sulama zamanı"),
    actualMl: field("Verilen su", "mL"),
    pumpSeconds: field("Pompa süresi", "sn"),
    beforeWeightG: field("Önceki ağırlık", "g"),
    afterWeightG: field("Sonraki ağırlık", "g"),
    beforeMoisturePct: field("Önceki nem", "%"),
    afterMoisturePct: field("Sonraki nem", "%"),
    wateredBy: hidden("Sulayan kişi"),
    note: hidden("Not"),
  },
  PUMP_CALIBRATION: {
    measuredAt: time("Deneme zamanı"),
    seconds: field("Süre", "sn"),
    milliliters: field("Su miktarı", "mL"),
    measuredBy: hidden("Ölçen kişi"),
    note: hidden("Not"),
  },
  SETTINGS: {
    startDate: day("Deney başlangıcı"),
    endDate: day("Deney bitişi"),
    plannedSampleSeconds: field("Planlanan ölçüm aralığı", "sn"),
    plannedDeviceId: hidden("Planlanan cihaz kimliği"),
    pumpFlowOverrideMlPerSecond: field("Elle girilen pompa debisi", "mL/sn"),
    sharedMoistureMinPct: field("Ortak nem alt sınırı", "%"),
    sharedMoistureMaxPct: field("Ortak nem üst sınırı", "%"),
    voltageDeltaMv: field("Gerilim değişim eşiği", "mV"),
    voltageWindowMinutes: field("Gerilim karşılaştırma penceresi", "dk"),
    wateringDeficitMl: field("Sulama uyarısı eşiği", "mL"),
    maxWeighInAgeHours: field("En eski geçerli tartım", "saat"),
    offlineAfterSeconds: field("Çevrimdışı sayılma süresi", "sn"),
    dailyDueMinute: field("Günlük son kayıt dakikası (00:00'dan)", "dk"),
  },
  CALIBRATION_TRIAL: {
    kind: choice("Deneme türü", {
      SOIL_MOISTURE: "Toprak nemi",
      SOIL_WATER_HOLDING: "Toprağın su tutması",
      FILTER_CONTROL: "Filtre kontrolü",
      ADS1115_MULTIMETER: "ADS1115 ve multimetre",
    }),
    seriesLabel: hidden("Seri"),
    measuredAt: time("Ölçüm zamanı"),
    dryAdcCount: field("Kuru ham değer"),
    wetAdcCount: field("Islak ham değer"),
    drainedWetSoilG: field("Süzülmüş ıslak toprak", "g"),
    filterMetric: hidden("Filtre ölçümü"),
    filterUnit: hidden("Filtre birimi"),
    filterBefore: field("Filtre öncesi"),
    filterAfter: field("Filtre sonrası"),
    adsChannel: field("ADS kanalı"),
    adsMv: field("Cihaz ölçümü", "mV"),
    multimeterMv: field("Multimetre ölçümü", "mV"),
    measuredBy: hidden("Ölçen kişi"),
    note: hidden("Not"),
  },
  ELECTRODE: {
    potId: pot,
    position: field("Konum"),
    material: hidden("Malzeme"),
    lengthMm: field("Uzunluk", "mm"),
    widthMm: field("Genişlik", "mm"),
    thicknessMm: field("Kalınlık", "mm"),
    diameterMm: field("Çap", "mm"),
    contactAreaMm2: field("Temas alanı", "mm²"),
    startMassG: field("Başlangıç kütlesi", "g"),
    endMassG: field("Son kütle", "g"),
    fittedOn: day("Takılma tarihi"),
    replacedOn: day("Değiştirilme tarihi"),
    oxidationNote: hidden("Oksitlenme notu"),
    assets: photos,
  },
  JOURNAL_ENTRY: {
    kind: choice("Kayıt türü", {
      OBSERVATION: "Gözlem",
      PROBLEM: "Sorun",
      INTERVENTION: "Müdahale",
    }),
    occurredAt: time("Olay zamanı"),
    recordedBy: hidden("Kaydeden kişi"),
    body: hidden("Metin"),
    assets: photos,
  },
  JOURNAL_TASK: {
    day: day("Gün"),
    title: hidden("Görev"),
    addedBy: hidden("Ekleyen kişi"),
    completedAt: time("Tamamlanma zamanı"),
    completedBy: hidden("Tamamlayan kişi"),
  },
};

export const CORRECTION_ENTITY_LABELS: Record<CorrectionEntity, string> = {
  POT: "Saksı profili",
  LAB_RESULT: "Laboratuvar sonucu",
  WEIGHT_ENTRY: "Tartım",
  WATERING: "Sulama",
  PUMP_CALIBRATION: "Pompa denemesi",
  SETTINGS: "Deney ayarları",
  CALIBRATION_TRIAL: "Kalibrasyon denemesi",
  ELECTRODE: "Elektrot",
  JOURNAL_ENTRY: "Günlük kaydı",
  JOURNAL_TASK: "Günlük görevi",
};

const BOOKKEEPING = new Set(["id", "version", "createdAt", "updatedAt"]);

/** The only nested keys a snapshot may hold, so included bytes cannot slip in. */
const NESTED_KEYS = {
  file: ["id", "mime"],
  photos: ["id", "photoSlot"],
  parameters: ["key", "customLabel", "numericValue", "textValue", "unit", "method"],
} as const;

/** Typed texts of a lab parameter, with the words shown when one changed. */
const PARAMETER_TEXTS = {
  customLabel: "ad",
  textValue: "metin değeri",
  unit: "birim",
  method: "yöntem",
} as const;
type ParameterText = keyof typeof PARAMETER_TEXTS;
const PARAMETER_TEXT_KEYS = Object.keys(PARAMETER_TEXTS) as ParameterText[];

const STANDARD_UNITS: ReadonlySet<unknown> = new Set(LAB_PARAMETERS.flatMap(({ units }) => units));
const OTHER_UNIT = "özel birim";

/** A unit outside the standard list was typed by hand, so only its presence is kept. */
const safeUnit = (unit: unknown): string | null =>
  unit === null || unit === undefined
    ? null
    : STANDARD_UNITS.has(unit)
      ? String(unit)
      : OTHER_UNIT;

type DecimalLike = { toFixed(): string };

const isDecimal = (value: unknown): value is DecimalLike =>
  typeof value === "object" && value !== null && "toFixed" in value;

const trimZeros = (value: string) =>
  value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;

/** One spelling per value: decimals and times become strings, undefined becomes null. */
function plain(value: unknown): Prisma.InputJsonValue | null {
  if (value === null || value === undefined) return null;
  if (isDecimal(value)) return trimZeros(value.toFixed());
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  return value as Prisma.InputJsonValue;
}

function pick(value: unknown, keys: readonly string[]) {
  const source = value as AuditValues;
  return Object.fromEntries(keys.map((key) => [key, plain(source[key])]));
}

function readField(row: AuditValues, key: string, kind: Field["kind"]) {
  const value = row[key];
  if (kind === "file") return value ? pick(value, NESTED_KEYS.file) : null;
  if (kind === "photos" || kind === "parameters") {
    const order = kind === "photos" ? "photoSlot" : "key";
    return (Array.isArray(value) ? value : [])
      .map((item) => pick(item, NESTED_KEYS[kind]))
      .sort((a, b) => (String(a[order]) < String(b[order]) ? -1 : 1));
  }
  return plain(value);
}

/**
 * Our form makes random custom keys, but the API also takes readable ones. Those
 * are hashed: the same key still matches between the old and the new values.
 */
function safeKey(value: unknown): string {
  const key = String(value);
  if (labParameterMeta(key) || /^custom:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key)) {
    return key;
  }
  return `custom:${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

/** Lab parameters without typed text; `changedTexts` names the texts that differ from `previous`. */
function safeParameters(row: AuditValues, previous: AuditValues | null) {
  const read = (values: AuditValues) =>
    readField(values, "parameters", "parameters") as Record<string, Prisma.InputJsonValue | null>[];
  const old = new Map(previous ? read(previous).map((item) => [item.key, item]) : []);
  return read(row).map((item) => {
    const was = old.get(item.key);
    const changedTexts = was ? PARAMETER_TEXT_KEYS.filter((name) => was[name] !== item[name]) : [];
    return {
      key: safeKey(item.key),
      numericValue: item.numericValue,
      unit: safeUnit(item.unit),
      ...(changedTexts.length > 0 ? { changedTexts } : {}),
    };
  });
}

/**
 * The numbers, times, choices and safe file metadata of a record, without any
 * typed text. Pass the old row as `previous` when `row` is the edited one.
 */
export function correctionSnapshot(
  entity: CorrectionEntity,
  row: AuditValues,
  previous: AuditValues | null = null,
) {
  return Object.fromEntries(
    Object.entries(FIELDS[entity])
      .filter(([key, { kind }]) => kind !== "private" && key in row)
      .map(([key, { kind }]) => [
        key,
        kind === "parameters" ? safeParameters(row, previous) : readField(row, key, kind),
      ]),
  );
}

/** Names of the fields in `after` that differ from `before`; empty for a no-op save. */
export function changedFields(
  entity: CorrectionEntity,
  before: AuditValues,
  after: AuditValues,
): string[] {
  return Object.keys(after).filter((key) => {
    if (BOOKKEEPING.has(key)) return false;
    const kind = FIELDS[entity][key]?.kind;
    return (
      JSON.stringify(readField(before, key, kind)) !== JSON.stringify(readField(after, key, kind))
    );
  });
}

export type CorrectionInput = {
  entity: CorrectionEntity;
  entityId: string | number;
  /** The version the change started from. */
  fromVersion: number;
  /** The stored row, with `asset`, `assets` or `parameters` when it has them. */
  before: AuditValues;
  /** New values, may be partial; null means the record was deleted. */
  after: AuditValues | null;
};

/**
 * Writes one history row; call it in the transaction of the change and let its
 * errors through, so that the change rolls back. Does nothing without a change.
 */
export async function appendCorrection(tx: Tx, input: CorrectionInput): Promise<void> {
  const { entity, fromVersion, before, after } = input;
  const fields = after
    ? changedFields(entity, before, after)
    : Object.keys(FIELDS[entity]).filter((key) => {
        const value = readField(before, key, FIELDS[entity][key]?.kind);
        return Array.isArray(value) ? value.length > 0 : value !== null;
      });
  if (after && fields.length === 0) return;

  await tx.experimentCorrection.create({
    data: {
      entity,
      entityId: String(input.entityId),
      action: after ? "UPDATE" : "DELETE",
      fromVersion,
      toVersion: after ? fromVersion + 1 : null,
      changedFields: fields,
      before: correctionSnapshot(entity, before),
      // Left out for a delete, which stores SQL NULL.
      ...(after ? { after: correctionSnapshot(entity, { ...before, ...after }, before) } : {}),
    },
    select: { id: true },
  });
}

// --- Reading -----------------------------------------------------------------

/** Both texts are null when only the fact of the change is kept. */
export type CorrectionChange = { label: string; before: string | null; after: string | null };

export type CorrectionDto = {
  id: string;
  entity: CorrectionEntity;
  action: CorrectionAction;
  /** Turkish record name, for example "Tartım · Kanal 3". */
  title: string;
  /** UTC ISO time. */
  changedAt: string;
  /** For a delete, `after` is always null and `before` holds the lost value. */
  changes: CorrectionChange[];
};

export type CorrectionPage = {
  entries: CorrectionDto[];
  page: number;
  pageCount: number;
  total: number;
};

export type CorrectionRow = {
  id: bigint;
  entity: CorrectionEntity;
  entityId: string;
  action: CorrectionAction;
  changedFields: string[];
  before: unknown;
  after: unknown;
  changedAt: Date;
};

const EMPTY = "Boş";

const timeFormat = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: TIME_ZONE,
});
const dayFormat = new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeZone: "UTC" });

const asValues = (value: unknown): AuditValues =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as AuditValues) : {};

const asList = (value: unknown): AuditValues[] =>
  Array.isArray(value) ? value.map(asValues) : [];

const numberText = (value: string) =>
  /^-?\d+\.\d+$/.test(value) ? value.replace(".", ",") : value;

function valueText({ kind, unit, choices }: Field, value: unknown): string {
  if (kind === "photos") return `${asList(value).length} fotoğraf`;
  if (value === null || value === undefined) return EMPTY;
  if (kind === "file") return asValues(value).mime === "PDF" ? "PDF" : "Fotoğraf";
  const text = String(value);
  if (kind === "time" || kind === "day") {
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return text;
    return (kind === "time" ? timeFormat : dayFormat).format(date);
  }
  if (choices) return choices[text] ?? text;
  if (!unit) return numberText(text);
  return unit === "%" ? `%${numberText(text)}` : `${numberText(text)} ${unit}`;
}

function parameterText(item: AuditValues | undefined): string {
  if (!item) return EMPTY;
  if (typeof item.numericValue !== "string") return "Metin değeri";
  const unit = safeUnit(item.unit);
  return `${numberText(item.numericValue)}${unit ? ` ${unit}` : ""}`;
}

/**
 * The lines of each parameter that was added, removed or changed. Rows written
 * before typed text was left out still hold it, so it is only compared here.
 */
function parameterChanges(before: unknown, after: unknown, deleted: boolean): CorrectionChange[] {
  const byKey = (value: unknown) => new Map(asList(value).map((item) => [String(item.key), item]));
  const old = byKey(before);
  const now = byKey(after);
  return [...new Set([...old.keys(), ...now.keys()])].flatMap((key): CorrectionChange[] => {
    const [was, is] = [old.get(key), now.get(key)];
    const label = labParameterMeta(key)?.label ?? "Özel parametre";
    const values = { before: parameterText(was), after: parameterText(is) };
    if (deleted) return [{ label, before: values.before, after: null }];
    if (!was || !is) return [{ label, ...values }];

    const noted = Array.isArray(is.changedTexts) ? is.changedTexts : [];
    const texts = PARAMETER_TEXT_KEYS.filter((name) => {
      // These two are already visible in the value line when it changed.
      const inValue = name === "textValue" || name === "unit";
      if (inValue && values.before !== values.after) return false;
      return noted.includes(name) || (was[name] ?? null) !== (is[name] ?? null);
    });
    return [
      ...(values.before === values.after ? [] : [{ label, ...values }]),
      ...texts.map((name) => ({
        label: `${label} (${PARAMETER_TEXTS[name]})`,
        before: null,
        after: null,
      })),
    ];
  });
}

/** Turns a stored row into Turkish text. */
export function toCorrectionDto(row: CorrectionRow): CorrectionDto {
  const fields = FIELDS[row.entity];
  const before = asValues(row.before);
  const after = asValues(row.after);
  const deleted = row.action === "DELETE";

  const changes = row.changedFields.flatMap((key): CorrectionChange[] => {
    const known = fields[key];
    if (!known || known.kind === "private") {
      return [{ label: known?.label ?? "Diğer bilgi", before: null, after: null }];
    }
    if (known.kind === "parameters") return parameterChanges(before[key], after[key], deleted);
    const was = valueText(known, before[key]);
    const is = valueText(known, after[key]);
    // A replaced file has the same description as the old one.
    const replaced = known.kind === "file" && was === is;
    return [
      { label: known.label, before: was, after: deleted ? null : replaced ? `Yeni ${is}` : is },
    ];
  });

  // Fixed choices only: they tell records apart without any typed text.
  const channel = row.entity === "POT" ? row.entityId : before.potId;
  const type = fields.kind?.choices?.[String(before.kind)];
  const title = [
    CORRECTION_ENTITY_LABELS[row.entity],
    type,
    channel ? `Kanal ${String(channel)}` : null,
    row.entity === "ELECTRODE" ? before.position : null,
  ];
  return {
    id: row.id.toString(),
    entity: row.entity,
    action: row.action,
    title: title.filter(Boolean).join(" · "),
    changedAt: row.changedAt.toISOString(),
    changes,
  };
}

export const CORRECTION_PAGE_SIZE = 20;

/**
 * Newest first, optionally only [start, end) of `range`. Live view only:
 * callers skip it in demo view and show an error when it throws.
 */
export async function listCorrections(
  prisma: PrismaClient,
  requestedPage: number,
  range: { start: Date; end: Date } | null = null,
): Promise<CorrectionPage> {
  const where = range ? { changedAt: { gte: range.start, lt: range.end } } : {};
  const total = await prisma.experimentCorrection.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / CORRECTION_PAGE_SIZE));
  const page = Math.min(Math.max(1, requestedPage), pageCount);
  const rows = await prisma.experimentCorrection.findMany({
    where,
    orderBy: [{ changedAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * CORRECTION_PAGE_SIZE,
    take: CORRECTION_PAGE_SIZE,
  });
  return { entries: rows.map(toCorrectionDto), page, pageCount, total };
}

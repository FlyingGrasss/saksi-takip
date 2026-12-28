import type { Prisma } from "@/generated/prisma/client";
import {
  COMMON_SAMPLE_LABEL,
  LAB_GROUP_LABELS,
  LAB_PARAMETERS,
  createCustomKey,
  labParameterLabel,
  labParameterMeta,
  labUpdateSchema,
  type AssetDto,
  type LabCreatePayload,
  type LabParameterDto,
  type LabParameterGroup,
  type LabParameterPayload,
  type LabResultDto,
} from "./contracts";
import { isCalendarDate, parseDecimal } from "./numbers";

// Pure lab-result rules, shared by the page, the form and the route handlers.
// Prisma is a type-only import so this file stays client-safe.

export const LAB_PATH = "/lab-results";
export const LAB_PAGE_SIZE = 10;
export const EMPTY_LAB_MESSAGE = "En az bir parametre girin ya da PDF raporu ekleyin.";

// --- Samples -----------------------------------------------------------------

/** "common" is the shared sample; "1".."6" are pot ids. */
export const LAB_SAMPLES = ["common", "1", "2", "3", "4", "5", "6"] as const;
export type LabSample = (typeof LAB_SAMPLES)[number];

export function parseSample(value: unknown): LabSample | null {
  return LAB_SAMPLES.find((sample) => sample === value) ?? null;
}

export function sampleOf(potId: number | null): LabSample {
  return parseSample(String(potId)) ?? "common";
}

export function samplePotId(sample: LabSample): number | null {
  return sample === "common" ? null : Number(sample);
}

export type SampleLabels = Record<LabSample, string>;

/** Labels show the editable pot number; the keys stay the fixed pot ids. */
export function sampleLabels(
  pots: ReadonlyArray<{ id: number; number: number; name: string | null }>,
): SampleLabels {
  const byId = new Map(pots.map((pot) => [pot.id, pot]));
  const label = (sample: LabSample) => {
    const id = samplePotId(sample);
    if (id === null) return COMMON_SAMPLE_LABEL;
    const pot = byId.get(id);
    if (!pot) return `Elektrot kanalı ${id}`;
    return pot.name ? `Saksı ${pot.number} · ${pot.name}` : `Saksı ${pot.number}`;
  };
  return Object.fromEntries(LAB_SAMPLES.map((sample) => [sample, label(sample)])) as SampleLabels;
}

// --- List and pagination -----------------------------------------------------

export type LabCursor = { analysisDate: string; id: string };

const CURSOR_PATTERN =
  /^(\d{4}-\d{2}-\d{2})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function formatCursor({ analysisDate, id }: LabCursor): string {
  return `${analysisDate}_${id}`;
}

/** Anything malformed means the first page. */
export function parseCursor(value: unknown): LabCursor | null {
  const match = typeof value === "string" ? CURSOR_PATTERN.exec(value) : null;
  if (!match || !isCalendarDate(match[1])) return null;
  return { analysisDate: match[1], id: match[2] };
}

/** Rows after the cursor in (analysisDate desc, id desc) order. */
export function labListWhere(
  sample: LabSample | null,
  after: LabCursor | null,
): Prisma.LabResultWhereInput {
  const where: Prisma.LabResultWhereInput = {};
  if (sample) where.potId = samplePotId(sample);
  if (after) {
    const analysisDate = new Date(`${after.analysisDate}T00:00:00.000Z`);
    where.OR = [
      { analysisDate: { lt: analysisDate } },
      { analysisDate, id: { lt: after.id } },
    ];
  }
  return where;
}

/** Expects up to `size + 1` rows; the extra one only proves there is more. */
export function toLabPage(rows: LabResultDto[], size = LAB_PAGE_SIZE) {
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > size && last ? formatCursor(last) : null };
}

export function labListHref(sample: LabSample | null, after: string | null = null): string {
  const query = new URLSearchParams();
  if (sample) query.set("sample", sample);
  if (after) query.set("after", after);
  const text = query.toString();
  return text ? `${LAB_PATH}?${text}` : LAB_PATH;
}

// --- DTO mapping -------------------------------------------------------------

export type LabResultRow = Omit<
  LabResultDto,
  "analysisDate" | "createdAt" | "updatedAt" | "parameters"
> & {
  analysisDate: Date;
  createdAt: Date;
  updatedAt: Date;
  parameters: Array<
    Omit<LabParameterDto, "numericValue"> & { numericValue: { toFixed(): string } | null }
  >;
  asset: AssetDto | null;
};

export function toLabResultDto(row: LabResultRow): LabResultDto {
  return {
    id: row.id,
    potId: row.potId,
    laboratoryName: row.laboratoryName,
    analysisDate: row.analysisDate.toISOString().slice(0, 10),
    parameters: row.parameters.map((parameter) => ({
      key: parameter.key,
      customLabel: parameter.customLabel,
      // toString() would switch to exponents for values such as 0.00000001.
      numericValue: parameter.numericValue?.toFixed() ?? null,
      textValue: parameter.textValue,
      unit: parameter.unit,
      method: parameter.method,
    })),
    asset: row.asset ? { id: row.asset.id, mime: row.asset.mime } : null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// --- Display -----------------------------------------------------------------

const dateFormat = new Intl.DateTimeFormat("tr-TR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function formatLabDate(day: string): string {
  return dateFormat.format(new Date(`${day}T00:00:00.000Z`));
}

/** Keeps every stored digit, only the separator becomes Turkish. */
export function labValueText(
  parameter: Pick<LabParameterDto, "numericValue" | "textValue">,
): string {
  return parameter.numericValue?.replace(".", ",") ?? parameter.textValue ?? "";
}

const isCustomKey = (key: string) => labParameterMeta(key) === null;

function customParameters(parameters: LabParameterDto[]) {
  return parameters
    .filter((parameter) => isCustomKey(parameter.key))
    .sort((a, b) => labParameterLabel(a).localeCompare(labParameterLabel(b), "tr"));
}

export type LabTableRow = {
  key: string;
  label: string;
  measured: { value: string; unit: string | null; method: string };
};

const PARAMETER_GROUPS = Object.keys(LAB_GROUP_LABELS) as LabParameterGroup[];

function toTableRow(label: string, parameter: LabParameterDto): LabTableRow {
  return {
    key: parameter.key,
    label,
    measured: {
      value: labValueText(parameter),
      unit: parameter.unit,
      method: parameter.method,
    },
  };
}

/** Measured standard parameters in their usual order, followed by the custom ones. */
export function labTableGroups(parameters: LabParameterDto[]) {
  const byKey = new Map(parameters.map((parameter) => [parameter.key, parameter]));
  const groups: Array<{ title: string; rows: LabTableRow[] }> = PARAMETER_GROUPS.map((group) => ({
    title: LAB_GROUP_LABELS[group],
    rows: LAB_PARAMETERS.flatMap((meta) => {
      const parameter = meta.group === group ? byKey.get(meta.key) : undefined;
      return parameter ? [toTableRow(meta.label, parameter)] : [];
    }),
  })).filter((group) => group.rows.length > 0);

  const custom = customParameters(parameters);
  if (custom.length > 0) {
    groups.push({
      title: "Özel parametreler",
      rows: custom.map((item) => toTableRow(labParameterLabel(item), item)),
    });
  }
  return groups;
}

// --- Form --------------------------------------------------------------------

export type LabFormParameter = {
  key: string;
  custom: boolean;
  label: string;
  value: string;
  unit: string;
  method: string;
  /** As saved, with the text shown for it; kept until the user changes `value`. */
  stored?: { shown: string; numericValue: string | null; textValue: string | null };
};

export type LabFormState = {
  /** Empty until the user picks a sample. */
  sample: LabSample | "";
  laboratoryName: string;
  analysisDate: string;
  parameters: LabFormParameter[];
};

/** Keys are form field names; parameters use `<parameter key>.<value|unit|method|label>`. */
export type LabFormErrors = Record<string, string>;

export type LabFields = Omit<LabCreatePayload, "id">;

function storedValue(parameter: LabParameterDto): Pick<LabFormParameter, "value" | "stored"> {
  const shown = labValueText(parameter);
  const { numericValue, textValue } = parameter;
  return { value: shown, stored: { shown, numericValue, textValue } };
}

const isMainKey = (key: string) => labParameterMeta(key)?.group === "main";

/** True when a parameter outside the main group is filled in or was added. */
export function hasOtherLabValues({ parameters }: LabFormState): boolean {
  return parameters.some((item) => item.custom || (!isMainKey(item.key) && item.value.trim() !== ""));
}

/** True when an error belongs to a parameter outside the main group. */
export function hasOtherLabErrors(errors: LabFormErrors): boolean {
  return Object.keys(errors).some((name) => {
    const dot = name.lastIndexOf(".");
    return dot > 0 && !isMainKey(name.slice(0, dot));
  });
}

/** Three percentages rounded to whole numbers can miss 100 by this much. */
const TEXTURE_SUM_TOLERANCE = 1.5;

/** Sand + silt + clay when all three are percentages and miss 100, else null. */
export function textureSumOff({ parameters }: LabFormState): number | null {
  let sum = 0;
  for (const key of ["sand", "silt", "clay"]) {
    const item = parameters.find((parameter) => parameter.key === key);
    if (!item || item.unit.trim() !== "%") return null;
    const value = parseDecimal(item.value, { integerDigits: 12, fractionDigits: 8 });
    if (value === null) return null;
    sum += Number(value);
  }
  const rounded = Math.round(sum * 100) / 100;
  return Math.abs(rounded - 100) > TEXTURE_SUM_TOLERANCE ? rounded : null;
}

export function newCustomParameter(method = ""): LabFormParameter {
  return { key: createCustomKey(), custom: true, label: "", value: "", unit: "", method };
}

export function labFormState(result: LabResultDto | null): LabFormState {
  const byKey = new Map(result?.parameters.map((parameter) => [parameter.key, parameter]));
  const standard = LAB_PARAMETERS.map((meta): LabFormParameter => {
    const stored = byKey.get(meta.key);
    return {
      key: meta.key,
      custom: false,
      label: meta.label,
      unit: stored ? (stored.unit ?? "") : (meta.units[0] ?? ""),
      method: stored?.method ?? "",
      ...(stored ? storedValue(stored) : { value: "" }),
    };
  });
  const custom = customParameters(result?.parameters ?? []).map(
    (stored): LabFormParameter => ({
      key: stored.key,
      custom: true,
      label: stored.customLabel ?? "",
      unit: stored.unit ?? "",
      method: stored.method,
      ...storedValue(stored),
    }),
  );

  return {
    sample: result ? sampleOf(result.potId) : "",
    laboratoryName: result?.laboratoryName ?? "",
    analysisDate: result?.analysisDate ?? "",
    parameters: [...standard, ...custom],
  };
}

/**
 * Text is accepted only when it is clearly meant as text ("<0,5", "eser"), so a
 * mistyped number such as "7,2o" is reported instead of being stored as text.
 */
function isTextValue(parameter: LabFormParameter, value: string): boolean {
  if (parameter.key === "texture_class") return true;
  if (parseDecimal(value, { integerDigits: 40, fractionDigits: 40, allowNegative: true })) {
    return false;
  }
  if (/^[<>≤≥~]/.test(value)) return true;
  return /\p{L}/u.test(value) && (parameter.custom || !/\d/.test(value));
}

function toParameterPayload(parameter: LabFormParameter): LabParameterPayload {
  const { stored } = parameter;
  const value = parameter.value.trim();
  const isText = value !== "" && isTextValue(parameter, value);
  const measured =
    stored && stored.shown === parameter.value
      ? { numericValue: stored.numericValue, textValue: stored.textValue }
      : { numericValue: isText ? null : value, textValue: isText ? value : null };
  return {
    key: parameter.key,
    customLabel: parameter.custom ? parameter.label : null,
    ...measured,
    unit: parameter.unit,
    method: parameter.method,
  };
}

/** A standard parameter without a value was not measured and is left out. */
export function labFormFields(state: LabFormState): LabFields {
  return {
    potId: state.sample ? samplePotId(state.sample) : null,
    laboratoryName: state.laboratoryName,
    analysisDate: state.analysisDate,
    parameters: state.parameters
      .filter((item) => item.value.trim() || (item.custom && item.label.trim()))
      .map(toParameterPayload),
  };
}

/**
 * What a failed write says about the data. "unknown": it may have been saved.
 * "rejected": this exact content was refused. "blocked": it never got that far,
 * so an earlier unknown attempt stays unknown.
 */
export function failureOutcome(failure: {
  status: number;
  code: string;
}): "unknown" | "rejected" | "blocked" {
  if (failure.code === "editor_unavailable") return "blocked";
  if (failure.status === 0 || failure.status === 408 || failure.status >= 500) return "unknown";
  return [400, 409, 413, 415, 422].includes(failure.status) ? "rejected" : "blocked";
}

/** One save exactly as it was sent, so it can be repeated or shown again. */
export type LabSaveRequest = {
  id: string;
  metadata: string;
  file: File | null;
  state: LabFormState;
  parameters: LabFields["parameters"];
};

export function sameLabRequest(a: LabSaveRequest, b: LabSaveRequest): boolean {
  return a.file === b.file && a.metadata === b.metadata;
}

/**
 * What saving a new record does while an earlier create may be stored.
 * `draft` builds the form's current content under the given operation id.
 */
export function planLabCreate(
  unresolved: LabSaveRequest | null,
  operationId: string,
  draft: (id: string) => LabSaveRequest,
): { action: "send"; request: LabSaveRequest } | { action: "ask" } {
  if (!unresolved) return { action: "send", request: draft(operationId) };
  return sameLabRequest(unresolved, draft(unresolved.id))
    ? { action: "send", request: unresolved }
    : { action: "ask" };
}

/** The create that is still unresolved after `request` got its answer. */
export function settleLabCreate(
  unresolved: LabSaveRequest | null,
  request: LabSaveRequest,
  answer: { editing: boolean; outcome: "saved" | ReturnType<typeof failureOutcome> },
): LabSaveRequest | null {
  // Saving another record says nothing about the lost create.
  if (answer.editing || answer.outcome === "blocked") return unresolved;
  return answer.outcome === "unknown" ? request : null;
}

export function describeLabRequest({ state }: LabSaveRequest): string {
  return `${state.laboratoryName.trim()}, ${formatLabDate(state.analysisDate)}`;
}

type Issue = { path: PropertyKey[]; message: string };

/** First message per dotted path, the shape sent with a 422 response. */
export function issueFields(issues: readonly Issue[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues) fields[issue.path.map(String).join(".")] ??= issue.message;
  return fields;
}

const FORM_NAMES: Record<string, string> = {
  potId: "sample",
  numericValue: "value",
  textValue: "value",
  key: "value",
  customLabel: "label",
};
const FORM_FIELDS = new Set(["potId", "laboratoryName", "analysisDate", "file"]);

/** Moves server or schema paths onto the form's own field names. */
export function toFormErrors(
  fields: Record<string, string>,
  parameters: ReadonlyArray<{ key: string }>,
): LabFormErrors {
  const errors: LabFormErrors = {};
  for (const [path, message] of Object.entries(fields)) {
    const match = /^parameters\.(\d+)\.(\w+)$/.exec(path);
    const parameter = match ? parameters[Number(match[1])] : undefined;
    if (match && parameter) {
      errors[`${parameter.key}.${FORM_NAMES[match[2]] ?? match[2]}`] ??= message;
    } else if (FORM_FIELDS.has(path)) {
      errors[FORM_NAMES[path] ?? path] ??= message;
    } else {
      errors.form ??= message;
    }
  }
  return errors;
}

/** Same rules as the server, checked before anything is uploaded. */
export function validateLabForm(state: LabFormState, hasPdf: boolean) {
  const fields = labFormFields(state);
  const parsed = labUpdateSchema.safeParse({ expectedVersion: 1, ...fields });
  const errors = parsed.success
    ? {}
    : toFormErrors(issueFields(parsed.error.issues), fields.parameters);

  if (!state.sample) errors.sample = "Numune seçin.";
  if (fields.parameters.length === 0 && !hasPdf) errors.form ??= EMPTY_LAB_MESSAGE;
  return { fields, errors };
}

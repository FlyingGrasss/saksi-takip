import { formatWeighTime } from "@/app/pots/[id]/forms";
import { calibrationFormToFields, decimalInput } from "@/app/watering/forms";
import type { CalibrationKind, CalibrationTrialDto } from "@/lib/calibration/contracts";
import { trialResults, type CalibrationGroup, type Quantity } from "@/lib/calibration/stats";
import { istanbulToUtc, utcToIstanbulInput } from "@/lib/experiment/numbers";

// Pure texts and conversions between stored trials, form fields and payloads.
// Field names equal payload keys, so server errors land on them.

type ValueInput = {
  name: string;
  label: string;
  hint?: string;
  inputMode?: "numeric" | "decimal";
  maxLength?: number;
  /** Offers the names used before, so that trials stay comparable. */
  suggest?: "metrics" | "units";
};

export type KindInfo = {
  headingId: string;
  /** Query parameter with the history page. */
  param: string;
  title: string;
  intro: string;
  addLabel: string;
  inputs: ValueInput[];
};

export const KIND_INFO: Record<CalibrationKind, KindInfo> = {
  SOIL_MOISTURE: {
    headingId: "nem-sensoru",
    param: "nem",
    title: "Toprak nem sensörü",
    intro:
      "Ortak nem sensörünün kuru ve ıslak topraktaki ham değerleri. Ortalamalar firmware için önerilen değerleri verir.",
    addLabel: "Nem denemesi ekle",
    inputs: [
      {
        name: "dryAdcCount",
        label: "Kuru ham değer",
        hint: "Sensör kuru topraktayken, 0–4095",
        inputMode: "numeric",
      },
      {
        name: "wetAdcCount",
        label: "Islak ham değer",
        hint: "Sensör ıslak topraktayken, 0–4095",
        inputMode: "numeric",
      },
    ],
  },
  SOIL_WATER_HOLDING: {
    headingId: "su-tutma",
    param: "su",
    title: "100 g toprağın su tutması",
    intro:
      "100 g kuru toprak ıslatılır, fazla suyu süzülür ve yeniden tartılır. Tutulan su, ıslak ağırlıktan 100 g çıkarılarak bulunur.",
    addLabel: "Su tutma denemesi ekle",
    inputs: [
      {
        name: "drainedWetSoilG",
        label: "Süzülmüş ıslak toprak (g)",
        hint: "Kabın ağırlığı hariç",
        inputMode: "decimal",
      },
    ],
  },
  FILTER_CONTROL: {
    headingId: "filtre-kontrolu",
    param: "filtre",
    title: "Filtre kontrolü",
    intro: "Aynı ölçümün filtreden önceki ve sonraki değeri.",
    addLabel: "Filtre denemesi ekle",
    inputs: [
      {
        name: "filterMetric",
        label: "Ölçülen özellik",
        hint: "Örneğin bulanıklık",
        maxLength: 48,
        suggest: "metrics",
      },
      { name: "filterUnit", label: "Birim", maxLength: 24, suggest: "units" },
      { name: "filterBefore", label: "Filtreden önce", inputMode: "decimal" },
      { name: "filterAfter", label: "Filtreden sonra", inputMode: "decimal" },
    ],
  },
  ADS1115_MULTIMETER: {
    headingId: "ads-multimetre",
    param: "ads",
    title: "ADS1115 ve multimetre",
    intro:
      "Aynı anda aynı kanaldan okunan iki gerilim. Artı fark, ADS1115’in multimetreden yüksek okuduğunu gösterir.",
    addLabel: "Gerilim denemesi ekle",
    inputs: [
      { name: "adsMv", label: "ADS1115 (mV)", inputMode: "decimal" },
      { name: "multimeterMv", label: "Multimetre (mV)", inputMode: "decimal" },
    ],
  },
};

/** Form content as typed; the server converts it. `adsChannel` is NaN until chosen. */
export type TrialFields = Record<string, string | number>;

/** Names used before, newest first; the first one fills a new form. */
export type TrialOptions = { series: string[]; metrics: string[]; units: string[] };

export function trialOptions(
  groups: readonly CalibrationGroup[],
  kind: CalibrationKind,
): TrialOptions {
  const own = groups.filter((group) => group.kind === kind);
  return {
    series: [...new Set(own.map((group) => group.seriesLabel))],
    metrics: [...new Set(own.flatMap((group) => group.filter?.metric ?? []))],
    units: [...new Set(own.flatMap((group) => group.filter?.unit ?? []))],
  };
}

export function trialFormValues(
  kind: CalibrationKind,
  entry: CalibrationTrialDto | null,
  options: TrialOptions,
  now: Date,
): TrialFields {
  const values = new Map<string, unknown>(Object.entries(entry ?? {}));
  const fields: TrialFields = {
    seriesLabel: entry?.seriesLabel ?? options.series[0] ?? "",
    measuredAt: utcToIstanbulInput(entry ? new Date(entry.measuredAt) : now),
    measuredBy: entry?.measuredBy ?? "",
    note: entry?.note ?? "",
  };
  for (const { name, suggest } of KIND_INFO[kind].inputs) {
    const value = values.get(name);
    const text = value === undefined ? "" : String(value);
    // Only numbers get a decimal comma; a metric or unit is kept as written.
    if (suggest) fields[name] = entry ? text : (options[suggest][0] ?? "");
    else fields[name] = decimalInput(text);
  }
  if (kind === "ADS1115_MULTIMETER") {
    fields.adsChannel = entry?.kind === kind ? entry.adsChannel : Number.NaN;
  }
  return fields;
}

/** Pass the stored entry when correcting one: an untouched time keeps its seconds. */
export function trialFormToFields(
  kind: CalibrationKind,
  form: FormData,
  original: Pick<CalibrationTrialDto, "measuredAt"> | null = null,
): TrialFields {
  const text = (name: string) => String(form.get(name) ?? "");
  const { measuredAt, measuredBy, note } = calibrationFormToFields(form, original);
  const fields: TrialFields = {
    kind,
    seriesLabel: text("seriesLabel"),
    measuredAt,
    measuredBy,
    note,
  };
  for (const { name } of KIND_INFO[kind].inputs) fields[name] = text(name);
  if (kind === "ADS1115_MULTIMETER") {
    // NaN turns into null in JSON, which the server rejects as a field error.
    const channel = text("adsChannel");
    fields.adsChannel = /^[1-6]$/.test(channel) ? Number(channel) : Number.NaN;
  }
  return fields;
}

/** Names an unconfirmed attempt. */
export function describeTrial(kind: CalibrationKind, fields: TrialFields): string {
  const time = istanbulToUtc(String(fields.measuredAt));
  const values = KIND_INFO[kind].inputs.map(({ name, label }) => `${label}: ${fields[name]}`);
  return [...values, time && formatWeighTime(time.toISOString())].filter(Boolean).join(", ");
}

export function formatQuantity(
  value: number,
  { unit, digits, signed }: Omit<Quantity, "label">,
): string {
  const number = new Intl.NumberFormat("tr-TR", {
    maximumFractionDigits: digits,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(value);
  return `${number} ${unit}`;
}

export const trialSummary = (trial: CalibrationTrialDto) =>
  trialResults(trial)
    .map((result) => `${result.label}: ${formatQuantity(result.value, result)}`)
    .join(" · ");

/** What was measured, where the results alone do not show it. */
export function trialSource(trial: CalibrationTrialDto): string | null {
  const show = (value: string, unit: string) =>
    formatQuantity(Number(value), { unit, digits: 2, signed: false });
  switch (trial.kind) {
    case "SOIL_WATER_HOLDING":
      return `Süzülmüş ıslak toprak: ${show(trial.drainedWetSoilG, "g")}`;
    case "FILTER_CONTROL":
      return trial.filterMetric;
    case "ADS1115_MULTIMETER":
      return `Kanal ${trial.adsChannel} · ADS1115: ${show(trial.adsMv, "mV")} · Multimetre: ${show(trial.multimeterMv, "mV")}`;
    default:
      return null;
  }
}

export function groupTitle(group: CalibrationGroup): string {
  if (group.filter) return `${group.seriesLabel} · ${group.filter.metric} (${group.filter.unit})`;
  if (group.adsChannel !== null) return `${group.seriesLabel} · Kanal ${group.adsChannel}`;
  return group.seriesLabel;
}

export const PUMP_PARAM = "deneme";

/** Pages by query parameter; the first page is left out of the link. */
export type HistoryPages = Record<string, number>;

export function calibrationHref(pages: HistoryPages, param: string, page: number): string {
  const search = new URLSearchParams(
    Object.entries({ ...pages, [param]: page })
      .filter(([, value]) => value > 1)
      .map(([key, value]) => [key, String(value)]),
  ).toString();
  return search ? `/calibration?${search}` : "/calibration";
}

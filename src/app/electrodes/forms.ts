import { decimalInput, formatCalendarDay } from "@/app/watering/forms";
import type { ElectrodeDto, MassLoss } from "@/lib/electrodes/contracts";
import { istanbulDay } from "@/lib/experiment/calendar";
import { isCalendarDate } from "@/lib/experiment/numbers";

// Text and form values for the electrode page. No React, so tests can import it.

/** Form content as typed; the server converts it. `potId` is NaN until chosen. */
export type ElectrodeFields = {
  potId: number;
  position: string;
  material: string;
  lengthMm: string;
  widthMm: string;
  thicknessMm: string;
  diameterMm: string;
  contactAreaMm2: string;
  startMassG: string;
  endMassG: string;
  oxidationNote: string;
  fittedOn: string;
  replacedOn: string;
};

export type ReplaceFields = ElectrodeFields & {
  replacesId: string;
  replacesVersion: number;
  previousEndMassG: string;
};

export function electrodeFormValues(
  entry: ElectrodeDto | null,
  now: Date,
  potId: number | null = null,
): ElectrodeFields {
  return {
    potId: entry?.potId ?? potId ?? Number.NaN,
    position: entry?.position ?? "",
    material: entry?.material ?? "",
    lengthMm: decimalInput(entry?.lengthMm),
    widthMm: decimalInput(entry?.widthMm),
    thicknessMm: decimalInput(entry?.thicknessMm),
    diameterMm: decimalInput(entry?.diameterMm),
    contactAreaMm2: decimalInput(entry?.contactAreaMm2),
    startMassG: decimalInput(entry?.startMassG),
    endMassG: decimalInput(entry?.endMassG),
    oxidationNote: entry?.oxidationNote ?? "",
    fittedOn: entry?.fittedOn ?? istanbulDay(now),
    replacedOn: entry?.replacedOn ?? "",
  };
}

/** A blank new electrode in the place of `current`; nothing measured is copied. */
export function replaceFormValues(current: ElectrodeDto, now: Date): ReplaceFields {
  return {
    ...electrodeFormValues(null, now, current.potId),
    position: current.position,
    material: current.material,
    replacesId: current.id,
    replacesVersion: current.version,
    previousEndMassG: decimalInput(current.endMassG),
  };
}

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export function electrodeFormToFields(form: FormData): ElectrodeFields {
  const potId = text(form, "potId");
  return {
    // NaN turns into null in JSON, which the server rejects as a field error.
    potId: /^[1-6]$/.test(potId) ? Number(potId) : Number.NaN,
    position: text(form, "position"),
    material: text(form, "material"),
    lengthMm: text(form, "lengthMm"),
    widthMm: text(form, "widthMm"),
    thicknessMm: text(form, "thicknessMm"),
    diameterMm: text(form, "diameterMm"),
    contactAreaMm2: text(form, "contactAreaMm2"),
    startMassG: text(form, "startMassG"),
    endMassG: text(form, "endMassG"),
    oxidationNote: text(form, "oxidationNote"),
    fittedOn: text(form, "fittedOn"),
    replacedOn: text(form, "replacedOn"),
  };
}

export function replaceFormToFields(form: FormData): ReplaceFields {
  return {
    ...electrodeFormToFields(form),
    replacesId: text(form, "replacesId"),
    replacesVersion: Number(text(form, "replacesVersion")),
    previousEndMassG: text(form, "previousEndMassG"),
  };
}

export function describeElectrode(fields: ElectrodeFields): string {
  const day = isCalendarDate(fields.fittedOn) ? `, ${formatCalendarDay(fields.fittedOn)}` : "";
  return `Kanal ${fields.potId}, ${fields.position} konumu, ${fields.material}${day}`;
}

const massFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 4 });
const percentFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });
/** Up to four decimals: electrode masses are finer than pot weights. */
export const formatMeasure = (value: string | number) => massFormat.format(Number(value));

/** Names the direction in words, so a gain never reads as a loss. */
export function massLossText(loss: MassLoss | null): string | null {
  if (!loss) return null;
  if (loss.grams === 0) return "Değişim yok (0 g)";
  const percent = Math.abs(loss.percent);
  const share = percent < 0.005 ? "%0,01'den az" : `%${percentFormat.format(percent)}`;
  return `${formatMeasure(Math.abs(loss.grams))} g ${loss.grams > 0 ? "kayıp" : "artış"} (${share})`;
}

export function dimensionsText(
  entry: Pick<ElectrodeDto, "lengthMm" | "widthMm" | "thicknessMm" | "diameterMm">,
): string {
  const parts: [string, string | null][] = [
    ["Uzunluk", entry.lengthMm],
    ["Genişlik", entry.widthMm],
    ["Kalınlık", entry.thicknessMm],
    ["Çap", entry.diameterMm],
  ];
  return parts
    .flatMap(([label, value]) => (value === null ? [] : [`${label} ${formatMeasure(value)} mm`]))
    .join(" · ");
}

export const potHeadingId = (potId: number) => `elektrot-kanal-${potId}`;

export const electrodesHref = (potId: number | null) =>
  potId === null ? "/electrodes" : `/electrodes?saksi=${potId}`;

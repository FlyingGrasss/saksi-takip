export const ANALYSIS_TIME_ZONE = "Europe/Istanbul";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const MIN_RANGE_MINUTES = 10;
export const MAX_RANGE_DAYS = 31;

export const RANGE_PRESETS = [
  { key: "6h", label: "6 saat", minutes: 6 * 60 },
  { key: "24h", label: "24 saat", minutes: 24 * 60 },
  { key: "3d", label: "3 gün", minutes: 3 * 24 * 60 },
  { key: "7d", label: "7 gün", minutes: 7 * 24 * 60 },
  { key: "31d", label: "31 gün", minutes: MAX_RANGE_DAYS * 24 * 60 },
] as const;

export type RangePreset = (typeof RANGE_PRESETS)[number]["key"];

const DEFAULT_PRESET = RANGE_PRESETS[1];

export type AnalysisRange = {
  /** Epoch milliseconds, start inclusive and end exclusive. */
  from: number;
  to: number;
  preset: RangePreset | null;
  /** Set when the request was refused and the default range is used instead. */
  error: string | null;
};

type Query = Record<string, string | string[] | undefined>;

const localFormat = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: ANALYSIS_TIME_ZONE,
});

function localParts(at: number) {
  const parts: Record<string, string> = {};
  for (const { type, value } of localFormat.formatToParts(at)) parts[type] = value;
  return parts;
}

/** "2026-12-23T14:05", the value format of a datetime-local input. */
export function toIstanbulInput(at: number): string {
  const { year, month, day, hour, minute } = localParts(at);
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

/** "2026-12-23 14:05:09" for downloads. */
export function toIstanbulText(at: number): string {
  return `${toIstanbulInput(at).replace("T", " ")}:${localParts(at).second}`;
}

/**
 * Istanbul wall-clock minute to epoch milliseconds, or null when that minute
 * does not exist. Türkiye has stayed on +03 since 2016; earlier winters used
 * +02, so both offsets are tried. A repeated minute gives the earlier instant.
 */
export function fromIstanbulInput(text: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(text);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const wallClock = Date.UTC(year, month - 1, day, hour, minute);
  for (const offset of [3 * HOUR, 2 * HOUR]) {
    if (toIstanbulInput(wallClock - offset) === text) return wallClock - offset;
  }
  return null;
}

function presetRange(preset: (typeof RANGE_PRESETS)[number], now: number, error: string | null) {
  return { from: now - preset.minutes * MINUTE, to: now, preset: preset.key, error };
}

export function parseAnalysisRange(query: Query, now: number): AnalysisRange {
  const refuse = (message: string) =>
    presetRange(DEFAULT_PRESET, now, `${message} Son 24 saat gösteriliyor.`);
  const { range, from, to } = query;

  if (from === undefined && to === undefined) {
    if (range === undefined) return presetRange(DEFAULT_PRESET, now, null);
    const preset = RANGE_PRESETS.find((option) => option.key === range);
    return preset ? presetRange(preset, now, null) : refuse("Geçersiz aralık.");
  }

  const start = typeof from === "string" ? fromIstanbulInput(from) : null;
  const end = typeof to === "string" ? fromIstanbulInput(to) : null;
  if (start === null || end === null) {
    return refuse("Başlangıç ve bitiş için geçerli bir tarih ve saat girin.");
  }
  if (start >= end) return refuse("Başlangıç bitişten önce olmalı.");
  if (start >= now) return refuse("Başlangıç gelecekte olamaz.");

  const cappedEnd = Math.min(end, now);
  if (cappedEnd - start > MAX_RANGE_DAYS * DAY) {
    return refuse(`Aralık en fazla ${MAX_RANGE_DAYS} gün olabilir.`);
  }
  if (cappedEnd - start < MIN_RANGE_MINUTES * MINUTE) {
    return refuse(`Aralık en az ${MIN_RANGE_MINUTES} dakika olmalı.`);
  }
  return { from: start, to: cappedEnd, preset: null, error: null };
}

const BUCKET_STEPS = [
  { maxMinutes: 6 * 60, bucketMinutes: 1 },
  { maxMinutes: 24 * 60, bucketMinutes: 5 },
  { maxMinutes: 3 * 24 * 60, bucketMinutes: 15 },
  { maxMinutes: 7 * 24 * 60, bucketMinutes: 30 },
  { maxMinutes: MAX_RANGE_DAYS * 24 * 60, bucketMinutes: 120 },
];

/** 31 days at 2 hours is 372 buckets, plus one for an unaligned start. */
export const MAX_BUCKETS = 373;

export function bucketMinutesFor(from: number, to: number): number {
  const minutes = (to - from) / MINUTE;
  const step = BUCKET_STEPS.find((option) => minutes <= option.maxMinutes);
  return (step ?? BUCKET_STEPS[BUCKET_STEPS.length - 1]).bucketMinutes;
}

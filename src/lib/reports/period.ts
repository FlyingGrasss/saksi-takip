import { dayBounds, istanbulDay, weekBounds } from "@/lib/experiment/calendar";
import { istanbulToUtc } from "@/lib/experiment/numbers";

// Pure and client-safe.

export type ReportKind = "day" | "week";

export type ReportPeriod = {
  kind: ReportKind;
  /** YYYY-MM-DD in Istanbul; the same day twice for a daily report. */
  firstDay: string;
  lastDay: string;
  /** Half-open: start <= instant < end. */
  start: Date;
  end: Date;
  /** False while the period is still running. */
  finished: boolean;
};

export type Refusal = { error: string };

const KIND_PARAMS: Record<string, ReportKind> = { gunluk: "day", haftalik: "week" };

export function periodQuery(kind: ReportKind, day: string): string {
  return `tur=${kind === "week" ? "haftalik" : "gunluk"}&gun=${day}`;
}

/** Without parameters: today's daily report. */
export function parseReportPeriod(
  query: { tur?: unknown; gun?: unknown },
  now: Date,
): ReportPeriod | Refusal {
  const kind = query.tur === undefined ? "day" : KIND_PARAMS[String(query.tur)];
  if (!kind) return { error: "Rapor türü günlük ya da haftalık olmalı." };

  const day = query.gun === undefined ? istanbulDay(now) : String(query.gun);
  const week = kind === "week" ? weekBounds(day) : null;
  const range = kind === "week" ? week : dayBounds(day);
  if (!range) return { error: "Geçerli bir tarih seçin." };
  if (range.start > now) return { error: "Henüz başlamamış bir dönem seçilemez." };

  return {
    kind,
    firstDay: week?.firstDay ?? day,
    lastDay: week?.lastDay ?? day,
    start: range.start,
    end: range.end,
    finished: range.end <= now,
  };
}

/** One sample every five seconds is 720 rows an hour; replayed samples come on top. */
export const RAW_MAX_HOURS = 24;
/** A day at one sample per 5 s is 17,280 rows; about 170 bytes each, under Vercel's 4.5 MB. */
export const RAW_MAX_ROWS = 20_000;

/** Two `datetime-local` values in Istanbul time. A longer range is refused, never cut. */
export function parseRawRange(
  from: string | null,
  to: string | null,
): { start: Date; end: Date } | Refusal {
  const start = from ? istanbulToUtc(from) : null;
  const end = to ? istanbulToUtc(to) : null;
  if (!start || !end) return { error: "Başlangıç ve bitiş için geçerli bir tarih ve saat girin." };
  if (start >= end) return { error: "Başlangıç bitişten önce olmalı." };
  if (end.getTime() - start.getTime() > RAW_MAX_HOURS * 3_600_000) {
    return {
      error: `Ham veri tek seferde en fazla ${RAW_MAX_HOURS} saatlik indirilebilir. Daha kısa bir aralık seçin.`,
    };
  }
  return { start, end };
}

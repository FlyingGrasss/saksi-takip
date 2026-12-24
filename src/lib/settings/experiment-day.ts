import { istanbulDay } from "@/lib/experiment/calendar";
import type { ExperimentSettingsDto } from "./contracts";

// Pure and client-safe.

export type ExperimentDay =
  | { status: "not_set" }
  | { status: "not_started" }
  /** The start date is day 1. */
  | { status: "running"; day: number }
  | { status: "finished" };

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00.000Z`) / 86_400_000;

/** Counts Istanbul calendar days; the end date is still a running day. */
export function experimentDay(
  settings: Pick<ExperimentSettingsDto, "startDate" | "endDate">,
  now: Date,
): ExperimentDay {
  const { startDate, endDate } = settings;
  if (!startDate) return { status: "not_set" };
  const today = istanbulDay(now);
  if (today < startDate) return { status: "not_started" };
  if (endDate && today > endDate) return { status: "finished" };
  return { status: "running", day: dayNumber(today) - dayNumber(startDate) + 1 };
}

export function experimentDayText(day: ExperimentDay): string {
  switch (day.status) {
    case "not_set":
      return "Başlangıç tarihi ayarlanmadı";
    case "not_started":
      return "Başlamadı";
    case "running":
      return `${day.day}. gün`;
    case "finished":
      return "Tamamlandı";
  }
}

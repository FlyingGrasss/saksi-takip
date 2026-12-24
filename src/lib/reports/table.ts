import { utcToIstanbulInput } from "@/lib/experiment/numbers";
import type { ReportPeriod } from "./period";

// Pure. One shape for the page, the CSV files and the workbook.

export type ReportSource = "Cihaz" | "Manuel" | "Hesaplanan";

/** `time` is an instant, `day` a calendar day written as YYYY-MM-DD. */
export type Cell = string | number | null | { time: Date } | { day: string };

export type SectionInfo = {
  /** Also the `bolum` value of a CSV download. */
  key: string;
  title: string;
  source: ReportSource;
  note?: string;
  columns: string[];
};

export type SectionData = {
  rows: Cell[][];
  /** Set when only the newest records were read. */
  limit: { count: number; of: string } | null;
};

/** Null data means the section could not be read; it is never an empty list. */
export type ReportSection = SectionInfo & { data: SectionData | null };

export type Report = { period: ReportPeriod; createdAt: Date; sections: ReportSection[] };

/** YYYY-MM-DDTHH:mm:ss in Istanbul. Offsets are whole minutes, so seconds carry over. */
export function istanbulWallClock(at: Date): string {
  return `${utcToIstanbulInput(at)}:${String(at.getUTCSeconds()).padStart(2, "0")}`;
}

export const dayText = (day: string) => day.split("-").reverse().join(".");

export function periodText({ kind, firstDay, lastDay }: ReportPeriod): string {
  return kind === "week" ? `${dayText(firstDay)} – ${dayText(lastDay)}` : dayText(firstDay);
}

export function limitText({ count, of }: NonNullable<SectionData["limit"]>): string {
  return `Eksik liste: yalnızca en yeni ${count} ${of} alındı. Tamamı için günlük raporu açın.`;
}

export function reportFileName({ kind, firstDay }: ReportPeriod, extension: string, part?: string) {
  const name = kind === "week" ? "haftalik-rapor" : "gunluk-rapor";
  return `${[name, firstDay, part].filter(Boolean).join("-")}.${extension}`;
}

import { csvText } from "@/lib/analysis/csv";
import { istanbulWallClock, type Cell, type ReportSection, type SectionData } from "./table";

const BOM = "\uFEFF";

/** Decimal comma and up to ten decimals: lab values keep all eight stored ones. */
function numberText(value: number): string {
  if (!Number.isFinite(value)) return "";
  const text = value.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 10 });
  return text === "-0" ? "0" : text.replace(".", ",");
}

function cellText(cell: Cell): string {
  if (cell === null) return "";
  if (typeof cell === "number") return numberText(cell);
  if (typeof cell === "string") return csvText(cell);
  return "time" in cell ? istanbulWallClock(cell.time).replace("T", " ") : cell.day;
}

export function encodeCsv(columns: string[], rows: Cell[][]): string {
  const lines = [columns, ...rows].map((row) => row.map(cellText).join(";"));
  return `${BOM}${lines.join("\r\n")}\r\n`;
}

/** The first column repeats where the data comes from, so the label stays with the file. */
export function encodeReportCsv(section: ReportSection & { data: SectionData }): string {
  return encodeCsv(
    ["Kaynak", ...section.columns],
    section.data.rows.map((row) => [section.source, ...row]),
  );
}

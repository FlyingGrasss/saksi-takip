export type CsvCell = string | number | null;

const BOM = "\uFEFF";

/** Decimal comma, at most four decimals, no grouping, never an exponent. */
export function csvNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  const text = value.toLocaleString("en-US", {
    useGrouping: false,
    maximumFractionDigits: 4,
  });
  return text === "-0" ? "0" : text.replace(".", ",");
}

/** A leading apostrophe stops spreadsheets from running the text as a formula. */
export function csvText(value: string): string {
  const safe = /^\s*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function csvCell(cell: CsvCell): string {
  if (cell === null) return "";
  return typeof cell === "number" ? csvNumber(cell) : csvText(cell);
}

export function toCsv(header: string[], rows: CsvCell[][]): string {
  return BOM + [header, ...rows].map((row) => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
}

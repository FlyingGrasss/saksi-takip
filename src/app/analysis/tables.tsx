import type { ReactNode } from "react";
import type { Description, FitResult } from "@/lib/analysis/stats";
import type { WateringComparison } from "@/lib/analysis/waterings";
import { formatNumber } from "@/lib/format";

const INSUFFICIENT = "Yetersiz veri";

const show = (value: number | null | undefined, digits: number) =>
  value === null || value === undefined ? INSUFFICIENT : formatNumber(value, digits);

/** Small slopes need significant digits, not a fixed number of decimals. */
const showSlope = (value: number | undefined) =>
  value === undefined
    ? INSUFFICIENT
    : new Intl.NumberFormat("tr-TR", { maximumSignificantDigits: 4 }).format(value);

function DataTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: string[];
  rows: Array<{ key: string; label: string; cells: ReactNode[] }>;
}) {
  return (
    <div
      role="region"
      aria-label={caption}
      tabIndex={0}
      className="mt-4 max-h-96 overflow-auto rounded-lg border border-line"
    >
      <table className="w-full min-w-[600px] border-collapse text-left text-xs">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line bg-subtle text-muted">
            <th
              scope="col"
              className="sticky left-0 border-r border-line bg-subtle px-3 py-2 font-medium"
            >
              Seri
            </th>
            {columns.map((column) => (
              <th key={column} scope="col" className="px-3 py-2 text-right font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.key}>
              <th
                scope="row"
                className="sticky left-0 max-w-32 border-r border-line bg-surface px-3 py-2 font-normal text-ink [overflow-wrap:anywhere]"
              >
                {row.label}
              </th>
              {row.cells.map((cell, index) => (
                <td key={columns[index]} className="tabular px-3 py-2 text-right text-ink">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DescriptionTable({
  caption,
  rows,
}: {
  caption: string;
  rows: Array<{
    key: string;
    label: string;
    stats: Description;
    zeros?: { count: number; total: number };
  }>;
}) {
  const hasZeros = rows.some((row) => row.zeros);
  return (
    <DataTable
      caption={caption}
      columns={[
        "n",
        "Ortalama",
        "En düşük",
        "En yüksek",
        "Std. sapma",
        ...(hasZeros ? ["0 mV ölçüm"] : []),
      ]}
      rows={rows.map(({ key, label, stats, zeros }) => ({
        key,
        label,
        cells: [
          stats.n,
          show(stats.mean, 1),
          show(stats.min, 1),
          show(stats.max, 1),
          show(stats.sd, 2),
          ...(zeros ? [`${formatNumber(zeros.count, 0)} / ${formatNumber(zeros.total, 0)}`] : []),
        ],
      }))}
    />
  );
}

export function FitTable({
  caption,
  rows,
}: {
  caption: string;
  rows: Array<{ key: string; label: string; result: FitResult }>;
}) {
  return (
    <DataTable
      caption={caption}
      columns={["n", "Pearson r", "R²", "Eğim", "Kesişim (mV)"]}
      rows={rows.map(({ key, label, result: { n, fit } }) => ({
        key,
        label,
        cells: [
          n,
          show(fit?.r, 3),
          show(fit?.r2, 3),
          showSlope(fit?.slope),
          show(fit?.intercept, 1),
        ],
      }))}
    />
  );
}

export function WateringTable({
  caption,
  rows,
}: {
  caption: string;
  rows: Array<{ label: string; time: string; comparison: WateringComparison }>;
}) {
  return (
    <DataTable
      caption={caption}
      columns={["Sulama", "Önce (mV)", "n önce", "Sonra (mV)", "n sonra", "Fark (mV)"]}
      rows={rows.map(({ label, time, comparison: { id, before, after, difference } }) => ({
        key: id,
        label,
        cells: [
          time,
          formatNumber(before.mv),
          before.n,
          formatNumber(after.mv),
          after.n,
          formatNumber(difference),
        ],
      }))}
    />
  );
}

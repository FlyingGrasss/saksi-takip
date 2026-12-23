import { formatNumber } from "@/lib/format";
import { describe, meanOf } from "./stats";

/** Mean of a group's channels per bucket, with the number of pots that had a value. */
export function groupMeans(
  buckets: ReadonlyArray<{ at: number; mv: ReadonlyArray<number | null> }>,
  potIds: readonly number[],
): Array<{ at: number; mean: number; pots: number }> {
  return buckets.flatMap(({ at, mv }) => {
    const values = potIds.map((id) => mv[id - 1]).filter((value) => Number.isFinite(value));
    const mean = meanOf(values);
    return mean === null ? [] : [{ at, mean, pots: values.length }];
  });
}

/** Text alternative of a chart; pass only the series that are drawn. */
export function summarizeSeries(
  title: string,
  series: ReadonlyArray<{ label: string; points: ReadonlyArray<readonly number[]> }>,
): string {
  const parts = series
    .filter((item) => item.points.length > 0)
    .map(({ label, points }) => {
      const { mean } = describe(points.map((point) => point[1]));
      const average =
        mean === null ? "ortalama için yetersiz veri" : `ortalama ${formatNumber(mean)}`;
      return `${label}: ${points.length} nokta, ${average}`;
    });
  return parts.length > 0 ? `${title}. ${parts.join("; ")}.` : `${title}. Gösterilen seri yok.`;
}

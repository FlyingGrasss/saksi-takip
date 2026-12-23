import { MultiLineChart } from "@/components/chart";
import { Card } from "@/components/ui";
import { POTS } from "@/lib/pots";
import type { Reading } from "@/lib/types";
import { alignedChannelValues } from "./helpers";

export function ElectrodeChartCard({
  readings,
  names,
}: {
  readings: Reading[];
  /** Unique series names in channel order. */
  names: string[];
}) {
  const times = readings.map((reading) => reading.recordedAt);
  const series = POTS.map((pot) => ({
    label: names[pot.index] ?? pot.name,
    color: pot.color,
    values: alignedChannelValues(readings, pot.index),
  }));

  return (
    <Card className="mt-3 px-4 py-4 sm:px-5">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold text-ink">Elektrot gerilimleri</h2>
        <p className="text-xs text-muted">Son 1 saat</p>
      </div>
      <MultiLineChart
        times={times}
        series={series}
        ariaLabel="Son 1 saatte 6 saksının elektrot gerilimleri, milivolt"
      />
    </Card>
  );
}

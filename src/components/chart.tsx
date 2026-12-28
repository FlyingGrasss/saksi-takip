import { formatDay, formatNumber, formatTime, formatTimeSeconds } from "@/lib/format";
import { cn } from "@/lib/cn";

type ChartSeries = {
  label: string;
  color: string;
  values: number[];
};

/**
 * The given colour in light. Dark uses the --series-* match from globals.css,
 * or a lightened version when there is none.
 */
export function seriesColor(hex: string) {
  return `var(--series-${hex.slice(1).toLowerCase()}, color-mix(in oklab, ${hex}, white var(--series-lift)))`;
}

const AXIS_TEXT_COLOR = "var(--color-muted)";
const GRID_LINE_COLOR = "var(--color-grid)";
const BASELINE_COLOR = "var(--color-line)";

function extent(values: number[]) {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
  if (min === max) return { min: min - 1, max: max + 1 };
  return { min, max };
}

export function Sparkline({
  values,
  color,
  label,
  className,
}: {
  values: number[];
  color: string;
  label: string;
  className?: string;
}) {
  const width = 132;
  const height = 38;
  const finite = values
    .map((value, index) => ({ value, index }))
    .filter((entry) => Number.isFinite(entry.value));

  if (finite.length < 2) {
    return (
      <div
        className={cn("flex h-[38px] items-center text-xs text-muted", className)}
        aria-hidden="true"
      >
        veri yok
      </div>
    );
  }

  const { min, max } = extent(finite.map((entry) => entry.value));
  const pad = (max - min) * 0.12;
  const low = min - pad;
  const high = max + pad;
  const stepX = width / Math.max(1, values.length - 1);
  const y = (value: number) => height - ((value - low) / (high - low)) * height;
  const points = finite
    .map((entry) => `${(entry.index * stepX).toFixed(1)},${y(entry.value).toFixed(1)}`)
    .join(" ");
  const last = finite[finite.length - 1];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={cn("h-[38px] w-[132px] overflow-visible", className)}
      role="img"
      aria-label={label}
    >
      <polyline
        points={points}
        fill="none"
        stroke={seriesColor(color)}
        strokeWidth={1.8}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={last.index * stepX} cy={y(last.value)} r={2.6} fill={seriesColor(color)} />
    </svg>
  );
}

type ChartLayout = {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
  xLabelCount: number;
  yTickCount: number;
  fontSize: number;
};

type TimeDomain = { min: number; max: number } | null;

function parseTimestamps(times: string[], count: number): Array<number | null> {
  const stamps: Array<number | null> = [];
  for (let index = 0; index < count; index += 1) {
    const raw = times[index];
    const stamp = typeof raw === "string" ? Date.parse(raw) : Number.NaN;
    stamps.push(Number.isFinite(stamp) ? stamp : null);
  }
  return stamps;
}

function timeDomain(stamps: Array<number | null>): TimeDomain {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const stamp of stamps) {
    if (stamp === null) continue;
    if (stamp < min) min = stamp;
    if (stamp > max) max = stamp;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;
  return { min, max };
}

function xLabelIndices(count: number, labelCount: number): number[] {
  if (count <= 0 || labelCount <= 0) return [];
  const indices = new Set<number>();
  for (let step = 0; step < labelCount; step += 1) {
    indices.add(Math.round((step * (count - 1)) / Math.max(1, labelCount - 1)));
  }
  return [...indices].sort((a, b) => a - b);
}

function ChartSvg({
  layout,
  times,
  stamps,
  series,
  count,
  low,
  high,
  domain,
  unit,
  tickDigits,
  dayAxis,
  secondAxis,
  ariaLabel,
}: {
  layout: ChartLayout;
  times: string[];
  stamps: Array<number | null>;
  series: ChartSeries[];
  count: number;
  low: number;
  high: number;
  domain: TimeDomain;
  unit: string;
  tickDigits: number;
  dayAxis: boolean;
  secondAxis: boolean;
  ariaLabel: string;
}) {
  const innerW = layout.width - layout.padLeft - layout.padRight;
  const innerH = layout.height - layout.padTop - layout.padBottom;
  const indexX = (index: number) =>
    layout.padLeft + (count <= 1 ? 0 : (index / (count - 1)) * innerW);
  const x = (index: number) => {
    if (domain === null) return indexX(index);
    const stamp = stamps[index];
    // A malformed timestamp must not poison the path; keep it inside the frame.
    if (stamp === null || stamp === undefined) return indexX(index);
    return (
      layout.padLeft + ((stamp - domain.min) / (domain.max - domain.min)) * innerW
    );
  };
  const y = (value: number) =>
    layout.padTop + (1 - (value - low) / (high - low)) * innerH;

  const ticks = Array.from(
    { length: layout.yTickCount },
    (_, index) => low + ((high - low) / (layout.yTickCount - 1)) * index,
  );
  const labels = xLabelIndices(count, layout.xLabelCount);

  return (
    <svg
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      className="h-auto w-full"
      role="img"
      aria-label={ariaLabel}
    >
      {ticks.map((value) => (
        <g key={value}>
          <line
            x1={layout.padLeft}
            x2={layout.width - layout.padRight}
            y1={y(value)}
            y2={y(value)}
            stroke={GRID_LINE_COLOR}
            strokeWidth={1}
          />
          <text
            x={layout.padLeft - 8}
            y={y(value) + layout.fontSize * 0.35}
            textAnchor="end"
            fontSize={layout.fontSize}
            fill={AXIS_TEXT_COLOR}
          >
            {formatNumber(value, tickDigits)}
          </text>
        </g>
      ))}

      <line
        x1={layout.padLeft}
        x2={layout.width - layout.padRight}
        y1={layout.padTop + innerH}
        y2={layout.padTop + innerH}
        stroke={BASELINE_COLOR}
        strokeWidth={1}
      />

      {labels.map((index) => {
        const stamp = stamps[index];
        return (
          <text
            key={`x-${index}`}
            x={x(index)}
            y={layout.height - 8}
            textAnchor={
              index === 0 ? "start" : index === count - 1 ? "end" : "middle"
            }
            fontSize={layout.fontSize}
            fill={AXIS_TEXT_COLOR}
          >
            {stamp === null
              ? ""
              : dayAxis
                ? formatDay(times[index])
                : secondAxis
                  ? formatTimeSeconds(times[index])
                  : formatTime(times[index])}
          </text>
        );
      })}

      {series.map((item) => {
        const points: string[] = [];
        let endX: number | null = null;
        let endY: number | null = null;

        for (let index = 0; index < count; index += 1) {
          const value = item.values[index];
          if (typeof value !== "number" || !Number.isFinite(value)) continue;
          const px = x(index);
          const py = y(value);
          points.push(`${px.toFixed(1)},${py.toFixed(1)}`);
          endX = px;
          endY = py;
        }

        return (
          <g key={item.label}>
            {points.length > 1 ? (
              <polyline
                points={points.join(" ")}
                fill="none"
                stroke={seriesColor(item.color)}
                strokeWidth={1.9}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ) : null}
            {endX !== null && endY !== null ? (
              <circle cx={endX} cy={endY} r={2.8} fill={seriesColor(item.color)} />
            ) : null}
          </g>
        );
      })}

      <text
        x={layout.padLeft}
        y={layout.padTop + layout.fontSize * 0.35}
        fontSize={layout.fontSize}
        fill={AXIS_TEXT_COLOR}
        textAnchor="start"
      >
        {unit}
      </text>
    </svg>
  );
}

function ChartLegend({ series }: { series: ChartSeries[] }) {
  return (
    <figcaption className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
      {series.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5 text-xs text-muted">
          <span
            aria-hidden="true"
            className="inline-block size-2 rounded-[2px]"
            style={{ backgroundColor: seriesColor(item.color) }}
          />
          {item.label}
        </span>
      ))}
    </figcaption>
  );
}

export function MultiLineChart({
  times,
  series,
  unit = "mV",
  height = 260,
  ariaLabel,
  dayAxis = false,
  secondAxis = false,
  tickDigits = 0,
  className,
}: {
  times: string[];
  series: ChartSeries[];
  unit?: string;
  height?: number;
  ariaLabel: string;
  dayAxis?: boolean;
  /** Shows seconds on the time axis; dayAxis wins when both are set. */
  secondAxis?: boolean;
  tickDigits?: number;
  className?: string;
}) {
  const count = Math.min(times.length, ...series.map((item) => item.values.length));
  const plotted = series.flatMap((item) => item.values.slice(0, count));
  const hasFiniteValue = plotted.some((value) => Number.isFinite(value));

  if (!hasFiniteValue || count === 0) {
    return (
      <figure className={cn("w-full", className)}>
        <div className="rounded-xl border border-dashed border-line-strong bg-subtle px-6 py-10 text-center text-sm text-muted">
          Grafik için yeterli veri yok
        </div>
        <ChartLegend series={series} />
      </figure>
    );
  }

  const { min, max } = extent(plotted);
  const pad = (max - min) * 0.08;
  // The padding alone must not suggest negative values.
  const low = min >= 0 ? Math.max(0, min - pad) : min - pad;
  const high = max + pad;

  const stamps = parseTimestamps(times, count);
  const domain = timeDomain(stamps);

  const compactLayout: ChartLayout = {
    width: 420,
    height: Math.max(120, height - 30),
    padLeft: 46,
    padRight: 12,
    padTop: 16,
    padBottom: 26,
    xLabelCount: 3,
    yTickCount: 3,
    fontSize: 12,
  };
  const wideLayout: ChartLayout = {
    width: 800,
    height,
    padLeft: 56,
    padRight: 18,
    padTop: 16,
    padBottom: 30,
    xLabelCount: 4,
    yTickCount: 4,
    fontSize: 12,
  };

  return (
    <figure className={cn("w-full", className)}>
      <div className="sm:hidden">
        <ChartSvg
          layout={compactLayout}
          times={times}
          stamps={stamps}
          series={series}
          count={count}
          low={low}
          high={high}
          domain={domain}
          unit={unit}
          tickDigits={tickDigits}
          dayAxis={dayAxis}
          secondAxis={secondAxis}
          ariaLabel={ariaLabel}
        />
      </div>
      <div className="hidden sm:block">
        <ChartSvg
          layout={wideLayout}
          times={times}
          stamps={stamps}
          series={series}
          count={count}
          low={low}
          high={high}
          domain={domain}
          unit={unit}
          tickDigits={tickDigits}
          dayAxis={dayAxis}
          secondAxis={secondAxis}
          ariaLabel={ariaLabel}
        />
      </div>
      <ChartLegend series={series} />
    </figure>
  );
}

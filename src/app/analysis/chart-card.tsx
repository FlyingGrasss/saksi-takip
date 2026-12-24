"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { seriesColor } from "@/components/chart";
import { DownloadIcon } from "@/components/icons";
import { Card } from "@/components/ui";
import { toCsv, type CsvCell } from "@/lib/analysis/csv";
import { toIstanbulText } from "@/lib/analysis/range";
import { summarizeSeries } from "@/lib/analysis/series";
import { cn } from "@/lib/cn";
import { formatDateTime, formatDay, formatNumber, formatTime } from "@/lib/format";

/**
 * scatter: [x, y, measurement time]
 * line:    [time, y, time]
 * segment: [start time, y, end time]
 * event:   [time, y, time], y compared with zero
 *
 * Further numbers are only written to the CSV, one per `extraColumns` entry.
 */
export type ChartPoint = [x: number, y: number, t: number, ...extra: number[]];
export type ChartKind = "scatter" | "line" | "segment" | "event";

export type PlotSeries = {
  key: string;
  label: string;
  color: string;
  points: ChartPoint[];
  fit?: { slope: number; intercept: number } | null;
};

type PlotProps = {
  kind: ChartKind;
  series: PlotSeries[];
  xLabel: string;
  yLabel: string;
  /** Selected period; only used by the time charts. */
  period: [number, number];
  /** Longer pauses break the line instead of being bridged. */
  maxGapMs?: number;
};

const HEIGHT = 300;
const PAD = { left: 54, right: 14, top: 26, bottom: 44 };
const TEXT = "#71717a";
const SERIES_STROKE = "stroke-(color:--series)";
const seriesStyle = (color: string) => ({ "--series": seriesColor(color) }) as CSSProperties;
const FONT = "ui-sans-serif, system-ui, sans-serif";
const DAY = 86_400_000;

function niceTicks(min: number, max: number, count: number): number[] {
  const rough = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((factor) => factor * power >= rough) ?? 10) * power;
  const first = Math.ceil(min / step);
  const last = Math.floor(max / step);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => (first + i) * step);
}

function paddedExtent(values: number[], padding: number): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (min === max) return [min - 1, max + 1];
  const pad = (max - min) * padding;
  return [min - pad, max + pad];
}

const tickText = (value: number, span: number) =>
  formatNumber(value, span < 1 ? 2 : span < 10 ? 1 : 0);

function timeText(at: number, span: number) {
  const iso = new Date(at).toISOString();
  if (span <= DAY) return formatTime(iso);
  return span <= 3 * DAY ? formatDateTime(iso) : formatDay(iso);
}

function Plot({
  kind,
  series,
  xLabel,
  yLabel,
  period,
  maxGapMs = Infinity,
  label,
  svgRef,
}: PlotProps & { label: string; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const [width, setWidth] = useState(640);

  // One user unit stays one CSS pixel, so labels are readable on phones.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, [svgRef]);

  const points = series.flatMap((item) => item.points);
  const isTime = kind !== "scatter";
  const [xMin, xMax] = isTime
    ? [
        points.reduce((min, point) => Math.min(min, point[0]), period[0]),
        points.reduce((max, point) => Math.max(max, point[2]), period[1]),
      ]
    : paddedExtent(points.map((point) => point[0]), 0.04);
  const yValues = points.map((point) => point[1]);
  const [yMin, yMax] = paddedExtent(kind === "event" ? [0, ...yValues] : yValues, 0.08);

  const right = width - PAD.right;
  const bottom = HEIGHT - PAD.bottom;
  const x = (value: number) => PAD.left + ((value - xMin) / (xMax - xMin)) * (right - PAD.left);
  const y = (value: number) => bottom - ((value - yMin) / (yMax - yMin)) * (bottom - PAD.top);

  const xTickCount = Math.max(2, Math.min(6, Math.floor((right - PAD.left) / 95)));
  const xTicks = isTime
    ? Array.from(
        { length: xTickCount },
        (_, index) => xMin + ((xMax - xMin) * index) / (xTickCount - 1),
      )
    : niceTicks(xMin, xMax, xTickCount);

  // Round caps turn the zero-length "h0" into a dot.
  const pathOf = (item: PlotSeries) =>
    item.points
      .map(([px, py, t], index) => {
        const start = `${x(px).toFixed(1)},${y(py).toFixed(1)}`;
        if (kind === "scatter" || kind === "event") return `M${start}h0`;
        if (kind === "segment") return `M${start}H${x(t).toFixed(1)}`;
        const before = item.points[index - 1];
        return before && px - before[0] <= maxGapMs ? `L${start}` : `M${start}h0`;
      })
      .join("");

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${width} ${HEIGHT}`}
      height={HEIGHT}
      className="block w-full fill-muted"
      role="img"
      aria-label={label}
      fontFamily={FONT}
      fontSize={11}
      // Attributes are the light colours the PNG copy keeps; the classes only
      // work on the page and follow the theme.
      fill={TEXT}
    >
      {niceTicks(yMin, yMax, 5).map((value) => (
        <g key={value}>
          <line x1={PAD.left} x2={right} y1={y(value)} y2={y(value)} stroke="#f1f1f3" className="stroke-grid" />
          <text x={PAD.left - 8} y={y(value) + 4} textAnchor="end" suppressHydrationWarning>
            {tickText(value, yMax - yMin)}
          </text>
        </g>
      ))}
      <line x1={PAD.left} x2={right} y1={bottom} y2={bottom} stroke="#d4d4d8" className="stroke-line-strong" />
      {kind === "event" ? (
        <line x1={PAD.left} x2={right} y1={y(0)} y2={y(0)} stroke="#a1a1aa" className="stroke-line-hover" />
      ) : null}
      {xTicks.map((value, index) => (
        <text
          key={value}
          x={x(value)}
          y={bottom + 17}
          textAnchor={
            !isTime ? "middle" : index === 0 ? "start" : index === xTickCount - 1 ? "end" : "middle"
          }
          suppressHydrationWarning
        >
          {isTime ? timeText(value, xMax - xMin) : tickText(value, xMax - xMin)}
        </text>
      ))}
      <text x={PAD.left} y={14}>
        {yLabel}
      </text>
      <text x={right} y={HEIGHT - 8} textAnchor="end">
        {xLabel}
      </text>

      {series.map((item) => (
        <path
          key={item.key}
          d={pathOf(item)}
          fill="none"
          stroke={item.color}
          className={SERIES_STROKE}
          style={seriesStyle(item.color)}
          strokeWidth={kind === "line" ? 1.8 : kind === "event" ? 7 : 4}
          strokeOpacity={kind === "scatter" ? 0.45 : 1}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {/* Drawn over the measured range only: the line is not a forecast. */}
      {series.map((item) => {
        if (!item.fit) return null;
        const { slope, intercept } = item.fit;
        const [from, to] = paddedExtent(item.points.map((point) => point[0]), 0);
        return (
          <line
            key={item.key}
            x1={x(from)}
            y1={y(slope * from + intercept)}
            x2={x(to)}
            y2={y(slope * to + intercept)}
            stroke={item.color}
            className={SERIES_STROKE}
            style={seriesStyle(item.color)}
            strokeWidth={2}
          />
        );
      })}
    </svg>
  );
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function wrapText(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && context.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  return [...lines, line];
}

/** Title, notes, chart and legend on one white canvas; nothing is fetched. */
async function renderPng(
  svg: SVGSVGElement,
  title: string,
  notes: string[],
  legend: Array<{ label: string; color: string }>,
): Promise<Blob> {
  const { width, height } = svg.viewBox.baseVal;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    new XMLSerializer().serializeToString(copy),
  )}`;
  await image.decode();

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available");

  const margin = 16;
  const titleFont = `600 16px ${FONT}`;
  const noteFont = `12px ${FONT}`;
  context.font = titleFont;
  const titleLines = wrapText(context, title, width);
  context.font = noteFont;
  const noteLines = notes.flatMap((note) => wrapText(context, note, width));
  const legendLines = legend.map((item) => ({
    color: item.color,
    lines: wrapText(context, item.label, width - 16),
  }));
  const chartTop = margin + titleLines.length * 21 + noteLines.length * 17 + 8;
  const legendTop = chartTop + height + 8;
  const legendRows = legendLines.reduce((sum, item) => sum + item.lines.length, 0);
  const totalWidth = width + margin * 2;
  const totalHeight = legendTop + legendRows * 18 + margin;

  // Phones have narrow charts, so the scale aims for a usable image width.
  const scale = Math.max(2, Math.min(4, 1600 / totalWidth));
  canvas.width = Math.round(totalWidth * scale);
  canvas.height = Math.round(totalHeight * scale);
  context.scale(scale, scale);
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, totalWidth, totalHeight);

  let top = margin + 14;
  context.fillStyle = "#18181b";
  context.font = titleFont;
  for (const line of titleLines) {
    context.fillText(line, margin, top);
    top += 21;
  }
  context.fillStyle = TEXT;
  context.font = noteFont;
  for (const line of noteLines) {
    context.fillText(line, margin, top);
    top += 17;
  }
  context.drawImage(image, margin, chartTop, width, height);
  top = legendTop + 12;
  for (const item of legendLines) {
    context.fillStyle = item.color;
    context.fillRect(margin, top - 9, 9, 9);
    context.fillStyle = "#18181b";
    for (const line of item.lines) {
      context.fillText(line, margin + 16, top);
      top += 18;
    }
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("PNG could not be created"))),
      "image/png",
    );
  });
}

const buttonClass =
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-line-hover disabled:opacity-60";

export function ChartCard({
  title,
  description,
  summaryTitle,
  csvColumns,
  extraColumns = [],
  fileName,
  source,
  periodText,
  emptyText,
  children,
  ...plot
}: PlotProps & {
  title: string;
  description: string;
  /** Starts the text alternative; the visible series are added to it. */
  summaryTitle: string;
  /** CSV headers of x and y; the time charts only use the second. */
  csvColumns: [string, string];
  extraColumns?: string[];
  fileName: string;
  /** "Demo verisi" or "Canlı ölçüm"; repeated in every download. */
  source: string;
  periodText: string;
  /** Why there is nothing to draw. */
  emptyText: string;
  children?: ReactNode;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const { kind, series } = plot;

  const filled = series.filter((item) => item.points.length > 0);
  const visible = filled.filter((item) => !hidden.includes(item.key));

  function toggle(key: string) {
    setHidden((keys) =>
      keys.includes(key) ? keys.filter((other) => other !== key) : [...keys, key],
    );
  }

  async function savePng() {
    if (!svgRef.current) return;
    setFailed(false);
    try {
      const notes = [`${source} · ${periodText}`, description];
      saveBlob(await renderPng(svgRef.current, title, notes, visible), `${fileName}.png`);
    } catch {
      setFailed(true);
    }
  }

  function saveCsv() {
    const [xColumn, yColumn] = csvColumns;
    const columns = {
      scatter: ["zaman_istanbul", xColumn, yColumn],
      line: ["zaman_istanbul", yColumn],
      segment: ["baslangic_istanbul", "bitis_istanbul", yColumn],
      event: ["zaman_istanbul", yColumn],
    }[kind];
    const header = ["kaynak", "seri", ...columns, ...extraColumns];
    const rows = filled.flatMap((item) =>
      item.points.map(([x, y, t, ...extra]): CsvCell[] => {
        const start = [source, item.label];
        if (kind === "scatter") return [...start, toIstanbulText(t), x, y, ...extra];
        if (kind === "segment") return [...start, toIstanbulText(x), toIstanbulText(t), y, ...extra];
        return [...start, toIstanbulText(x), y, ...extra];
      }),
    );
    saveBlob(
      new Blob([toCsv(header, rows)], { type: "text/csv;charset=utf-8" }),
      `${fileName}.csv`,
    );
  }

  return (
    <Card>
      <div className="border-b border-line px-4 py-3 sm:px-5">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <p className="mt-1 text-xs text-muted">{description}</p>
      </div>
      <div className="px-4 py-4 sm:px-5">
        {filled.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-strong bg-subtle px-4 py-10 text-center text-sm">
            <p className="font-medium text-ink">Yetersiz veri</p>
            <p className="mt-1 text-muted">{emptyText}</p>
          </div>
        ) : (
          <>
            {visible.length > 0 ? (
              <Plot
                {...plot}
                series={visible}
                label={summarizeSeries(summaryTitle, visible)}
                svgRef={svgRef}
              />
            ) : (
              <p className="flex h-[300px] items-center justify-center text-sm text-muted">
                Tüm seriler gizli.
              </p>
            )}
            <ul aria-label="Gösterilen seriler" className="mt-3 flex flex-wrap gap-1.5">
              {filled.map((item) => {
                const shown = !hidden.includes(item.key);
                return (
                  <li key={item.key} className="min-w-0 max-w-full">
                    <button
                      type="button"
                      aria-pressed={shown}
                      onClick={() => toggle(item.key)}
                      className={cn(
                        "flex min-h-8 max-w-full items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-left text-xs transition-colors [overflow-wrap:anywhere] hover:border-line-hover",
                        shown ? "text-ink" : "bg-subtle text-muted line-through",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-[2px]"
                        style={{ backgroundColor: shown ? seriesColor(item.color) : "var(--color-line-strong)" }}
                      />
                      <span className="min-w-0">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={savePng}
                disabled={visible.length === 0}
                aria-label={`${title}: PNG indir`}
                className={buttonClass}
              >
                <DownloadIcon className="size-3.5 text-muted" />
                PNG indir
              </button>
              <button
                type="button"
                onClick={saveCsv}
                aria-label={`${title}: CSV indir`}
                className={buttonClass}
              >
                <DownloadIcon className="size-3.5 text-muted" />
                CSV indir
              </button>
            </div>
            {failed ? (
              <p role="alert" className="mt-2 text-xs text-danger">
                PNG oluşturulamadı. Yeniden deneyin.
              </p>
            ) : null}
          </>
        )}
        {children}
      </div>
    </Card>
  );
}

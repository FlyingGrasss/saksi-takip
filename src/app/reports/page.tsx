import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { inputClass, secondaryButtonClass } from "@/components/form-classes";
import { RetryButton } from "@/app/settings/retry-button";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";
import { cn } from "@/lib/cn";
import { addDays, dayBounds, istanbulDay } from "@/lib/experiment/calendar";
import { utcToIstanbulInput } from "@/lib/experiment/numbers";
import { safeErrorCode } from "@/lib/experiment/pots";
import { loadReport } from "@/lib/reports/load";
import {
  RAW_MAX_HOURS,
  parseReportPeriod,
  periodQuery,
  type ReportPeriod,
} from "@/lib/reports/period";
import {
  dayText,
  istanbulWallClock,
  limitText,
  periodText,
  type Cell,
  type Report,
  type ReportSection,
} from "@/lib/reports/table";
import { resolveViewMode } from "@/lib/view-mode";
import { DownloadButton, RawDownloadForm } from "./downloads";
import { PrintButton } from "./print-button";
import "./print.css";

export const metadata: Metadata = {
  title: "Raporlar",
  description: "Günlük ve haftalık deney raporu",
};

const PATH = "/reports";
const numberFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 8 });

function cellText(cell: Cell): string {
  if (cell === null) return "—";
  if (typeof cell === "number") return numberFormat.format(cell);
  if (typeof cell === "string") return cell;
  if ("day" in cell) return dayText(cell.day);
  const [day, time] = istanbulWallClock(cell.time).split("T");
  return `${dayText(day)} ${time.slice(0, 5)}`;
}

function PeriodForm({ period, today }: { period: ReportPeriod; today: string }) {
  const step = period.kind === "week" ? 7 : 1;
  const next = addDays(period.firstDay, step);
  const href = (day: string) => `${PATH}?${periodQuery(period.kind, day)}`;
  return (
    <Card className="px-4 py-4 sm:px-5">
      <form
        key={`${period.kind}-${period.firstDay}`}
        action={PATH}
        method="get"
        className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"
      >
        <label className="min-w-0 text-xs font-medium text-muted">
          Rapor türü
          <select
            name="tur"
            defaultValue={period.kind === "week" ? "haftalik" : "gunluk"}
            className={cn(inputClass, "h-11")}
          >
            <option value="gunluk">Günlük</option>
            <option value="haftalik">Haftalık (pazartesi – pazar)</option>
          </select>
        </label>
        <label className="min-w-0 text-xs font-medium text-muted">
          Gün ya da haftanın bir günü
          <input
            type="date"
            name="gun"
            required
            max={today}
            defaultValue={period.firstDay}
            className={cn(inputClass, "h-11")}
          />
        </label>
        <button type="submit" className={cn(secondaryButtonClass, "h-11")}>
          Raporu aç
        </button>
      </form>
      <nav aria-label="Dönemler" className="mt-3 flex flex-wrap gap-2">
        <Link href={href(addDays(period.firstDay, -step))} className={secondaryButtonClass}>
          Önceki {period.kind === "week" ? "hafta" : "gün"}
        </Link>
        {next <= today ? (
          <Link href={href(next)} className={secondaryButtonClass}>
            Sonraki {period.kind === "week" ? "hafta" : "gün"}
          </Link>
        ) : null}
      </nav>
    </Card>
  );
}

function SectionTable({ section, rows }: { section: ReportSection; rows: Cell[][] }) {
  return (
    <div
      data-table
      role="region"
      aria-label={`${section.title} tablosu`}
      tabIndex={0}
      className="overflow-x-auto border-t border-line"
    >
      <table className="w-full min-w-max border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-line bg-subtle text-muted">
            {section.columns.map((column) => (
              <th key={column} scope="col" className="px-3 py-2 font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) => (
                <td
                  key={column}
                  className={cn(
                    "max-w-80 px-3 py-2 align-top text-ink [overflow-wrap:anywhere]",
                    typeof cell === "number" && "tabular",
                    typeof cell === "string" && "whitespace-pre-line",
                  )}
                >
                  {cellText(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({ section, query }: { section: ReportSection; query: string }) {
  const { data } = section;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
            {section.title} <Pill>{section.source}</Pill>
          </h2>
          {section.note ? <p className="mt-1 text-xs text-muted">{section.note}</p> : null}
          {data?.limit ? (
            <p className="mt-1 text-xs font-medium text-warn-strong">{limitText(data.limit)}</p>
          ) : null}
        </div>
        {data && data.rows.length > 0 ? (
          <DownloadButton
            small
            about={section.title}
            label="CSV indir"
            href={`/api/reports?${query}&bolum=${section.key}`}
          />
        ) : null}
      </div>
      {!data ? (
        <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3 sm:px-5">
          <p role="alert" className="text-sm text-danger">
            Bu bölüm yüklenemedi.
          </p>
          <span data-no-print>
            <RetryButton />
          </span>
        </div>
      ) : data.rows.length === 0 ? (
        <p className="border-t border-line px-4 py-3 text-sm text-muted sm:px-5">
          Bu dönemde kayıt yok.
        </p>
      ) : (
        <SectionTable section={section} rows={data.rows} />
      )}
    </Card>
  );
}

/** The last full slice of the period, or the hour that is running now. */
function rawDefaults(period: ReportPeriod, now: Date) {
  const end = period.finished ? period.end : now;
  const start = new Date(Math.max(period.start.getTime(), end.getTime() - RAW_MAX_HOURS * 3_600_000));
  return { from: utcToIstanbulInput(start), to: utcToIstanbulInput(end) };
}

async function readReport(period: ReportPeriod, now: Date): Promise<Report | null> {
  try {
    const { prisma } = await import("@/lib/db");
    return await loadReport(prisma, period, now);
  } catch (error) {
    console.error("[reports] read failed", { code: safeErrorCode(error) });
    return null;
  }
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const [params, mode] = await Promise.all([searchParams, resolveViewMode()]);

  if (mode === "demo") {
    return (
      <div>
        <PageHeader title="Raporlar" description="Günlük ve haftalık deney raporu" />
        <EmptyState
          title="Demo görünümündesiniz"
          description="Raporlar gerçek kayıtlardan hazırlanır ve yalnızca canlı görünümde gösterilir."
        />
      </div>
    );
  }

  const now = new Date();
  const today = istanbulDay(now);
  const parsed = parseReportPeriod(params, now);
  const bounds = dayBounds(today);
  if (!bounds) throw new Error("Today is outside the supported years");
  const period: ReportPeriod =
    "error" in parsed
      ? { kind: "day", firstDay: today, lastDay: today, ...bounds, finished: false }
      : parsed;
  const report = await readReport(period, now);
  const query = periodQuery(period.kind, period.firstDay);

  return (
    <div data-report>
      <PageHeader
        title={`${period.kind === "week" ? "Haftalık" : "Günlük"} rapor`}
        description={periodText(period)}
      >
        {period.finished ? null : <Pill tone="warn">Dönem henüz bitmedi</Pill>}
      </PageHeader>

      <div data-no-print className="mb-6 space-y-4">
        {"error" in parsed ? (
          <p role="alert" className="text-sm text-danger">
            {parsed.error} Bugünün raporu gösteriliyor.
          </p>
        ) : null}
        <PeriodForm period={period} today={today} />
        <div className="flex flex-wrap items-start gap-2">
          {report ? (
            <>
              <DownloadButton label="Excel indir" href={`/api/reports?${query}`} />
              <PrintButton />
            </>
          ) : null}
          <Link href="/reports/corrections" className={secondaryButtonClass}>
            Düzeltme geçmişi
          </Link>
          <a href="#ham-veri" className={secondaryButtonClass}>
            Ham veri
          </a>
        </div>
      </div>

      {report ? (
        <>
          <p className="mb-4 text-xs text-muted">
            {cellText({ time: report.createdAt })} itibarıyla kayıtlardan hazırlandı. Kayıtlar
            değişirse rapor da değişir. Saatler İstanbul saatidir. Saksı adları bugünkü adlardır.
          </p>
          <div className="space-y-6">
            {report.sections.map((section) => (
              <Section key={section.key} section={section} query={query} />
            ))}
          </div>
        </>
      ) : (
        <Card className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
          <p role="alert" className="text-sm text-danger">
            Rapor yüklenemedi. Kayıtlar okunamıyor.
          </p>
          <RetryButton />
        </Card>
      )}

      <div data-no-print id="ham-veri" className="mt-6 scroll-mt-20">
        <Card>
          <h2 className="flex flex-wrap items-center gap-2 px-4 pt-4 text-sm font-semibold text-ink sm:px-5">
            Ham sensör verisi <Pill>Cihaz</Pill>
          </h2>
          <RawDownloadForm key={query} {...rawDefaults(period, now)} hours={RAW_MAX_HOURS} />
        </Card>
      </div>
    </div>
  );
}

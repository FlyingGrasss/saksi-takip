import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { MultiLineChart } from "@/components/chart";
import { DownloadIcon } from "@/components/icons";
import { RangeTabs, parseRangeMinutes } from "@/components/range-tabs";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import {
  RANGE_OPTIONS,
  formatBucket,
  formatDateTime,
  formatDateTimeSeconds,
  formatMv,
  formatNumber,
} from "@/lib/format";
import { POTS } from "@/lib/pots";
import { getSnapshot } from "@/lib/readings";
import { resolveViewMode } from "@/lib/view-mode";

export const metadata: Metadata = {
  title: "Geçmiş",
  description: "Elektrot ve sensör kayıtları",
};

const TABLE_LIMIT = 60;

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const query = await searchParams;
  const range = parseRangeMinutes(query.minutes, 60);
  const snapshot = await getSnapshot(range, await resolveViewMode());

  // The shortest ranges have several buckets per minute, so HH:MM would repeat.
  const showSeconds = range < 60;
  const readings = snapshot.readings;
  const rangeLabel =
    RANGE_OPTIONS.find((option) => option.minutes === range)?.label ?? "1 saat";
  const rows = readings.slice(-TABLE_LIMIT).reverse();
  const times = readings.map((reading) => reading.recordedAt);
  const series = POTS.map((pot) => ({
    label: pot.name,
    color: pot.color,
    values: readings.map(
      (reading) => reading.electrodeMv[pot.index] ?? Number.NaN,
    ),
  }));

  return (
    <div>
      <PageHeader title="Geçmiş" description="Elektrot ve sensör kayıtları">
        <RangeTabs active={range} basePath="/history" />
      </PageHeader>

      {readings.length === 0 ? (
        <EmptyState
          title="Henüz kayıt yok"
          description="Seçilen aralıkta ölçüm bulunmuyor. Cihaz bağlanıp ilk paketi gönderdiğinde kayıtlar burada listelenir."
        >
          <Link
            href="/setup"
            className="inline-flex items-center rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-subtle"
          >
            Kuruluma git
          </Link>
        </EmptyState>
      ) : (
        <div className="space-y-6">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
              <h2 className="text-sm font-semibold text-ink">
                Elektrot gerilimleri
              </h2>
              <p className="text-xs text-muted">
                Son {rangeLabel} · mV
              </p>
            </div>
            <div className="px-4 py-4 sm:px-5">
              <MultiLineChart
                times={times}
                series={series}
                ariaLabel={`Son ${rangeLabel} için 6 saksının elektrot gerilimleri (mV)`}
                dayAxis={range >= 10080}
                secondAxis={showSeconds}
              />
            </div>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
              <h2 className="text-sm font-semibold text-ink">
                Kova ortalamaları
              </h2>
              <p className="text-xs text-muted">
                Son {rangeLabel} · {formatBucket(snapshot.bucketMinutes)}{" "}
                ortalaması · en yeni {rows.length} satır
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-subtle text-[11px] uppercase tracking-wide text-muted">
                    <th
                      scope="col"
                      className="sticky left-0 z-10 border-r border-line bg-subtle px-3 py-2 font-medium"
                    >
                      Kova başlangıcı
                    </th>
                    {POTS.map((pot) => (
                      <th
                        key={pot.index}
                        scope="col"
                        className="px-3 py-2 text-right font-medium"
                      >
                        {pot.index + 1}. mV
                      </th>
                    ))}
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Toprak °C
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Nem %
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Hava °C
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Hava %
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((row, rowIndex) => (
                    <tr key={`${row.recordedAt}-${rowIndex}`}>
                      <th
                        scope="row"
                        className="tabular sticky left-0 z-10 whitespace-nowrap border-r border-line bg-surface px-3 py-2 text-left font-normal text-muted"
                      >
                        {showSeconds
                          ? formatDateTimeSeconds(row.recordedAt)
                          : formatDateTime(row.recordedAt)}
                      </th>
                      {POTS.map((pot) => (
                        <td
                          key={pot.index}
                          className="tabular px-3 py-2 text-right text-ink"
                        >
                          {formatMv(row.electrodeMv[pot.index])}
                        </td>
                      ))}
                      <td className="tabular px-3 py-2 text-right text-ink">
                        {formatNumber(row.soilTempC)}
                      </td>
                      <td className="tabular px-3 py-2 text-right text-ink">
                        {formatNumber(row.soilMoisture)}
                      </td>
                      <td className="tabular px-3 py-2 text-right text-ink">
                        {formatNumber(row.airTempC)}
                      </td>
                      <td className="tabular px-3 py-2 text-right text-ink">
                        {formatNumber(row.airHumidity)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">
          CSV, seçilen aralığın zaman kovalarına göre ortalamasını noktalı
          virgülle ayrılmış olarak indirir. Ortalama alınmamış ölçümler için{" "}
          <Link href="/reports#ham-veri" className="font-medium text-ink underline">
            ham veri
          </Link>
          , dönem özeti için{" "}
          <Link href="/reports" className="font-medium text-ink underline">
            raporlar
          </Link>
          .
        </p>
        <a
          href={`/api/export?minutes=${range}`}
          download
          className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-subtle"
        >
          <DownloadIcon className="size-4 text-muted" />
          CSV indir
        </a>
      </div>
    </div>
  );
}

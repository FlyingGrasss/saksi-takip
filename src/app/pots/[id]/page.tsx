import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { MultiLineChart } from "@/components/chart";
import { ArrowLeftIcon } from "@/components/icons";
import { RangeTabs, parseRangeMinutes } from "@/components/range-tabs";
import { Card, EmptyState, PageHeader, Pill, Stat } from "@/components/ui";
import {
  RANGE_OPTIONS,
  formatDateTime,
  formatMv,
} from "@/lib/format";
import { potByIndex } from "@/lib/pots";
import { getSnapshot } from "@/lib/readings";
import { resolveViewMode } from "@/lib/view-mode";
import { STATUS_LABELS, potStatus } from "@/lib/thresholds";

type PotPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function potFromParam(id: string) {
  if (!/^[1-6]$/.test(id)) return null;
  return potByIndex(Number(id) - 1);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const pot = potFromParam(id);
  return {
    title: pot ? `Saksı ${pot.index + 1}` : "Saksı",
    description: "Bakır/çinko elektrot çifti · milivolt",
  };
}

export default async function PotPage({ params, searchParams }: PotPageProps) {
  await connection();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const pot = potFromParam(id);
  if (!pot) notFound();

  const range = parseRangeMinutes(query.minutes, 1440);
  const snapshot = await getSnapshot(range, await resolveViewMode());
  const rangeLabel =
    RANGE_OPTIONS.find((option) => option.minutes === range)?.label ?? "24 saat";

  const latest = snapshot.latest;
  const current = latest?.electrodeMv[pot.index] ?? null;
  const values = snapshot.readings
    .map((reading) => reading.electrodeMv[pot.index])
    .filter(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value),
    );

  const average =
    values.length > 0
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
  const lowest = values.length > 0 ? Math.min(...values) : null;
  const highest = values.length > 0 ? Math.max(...values) : null;
  const status = potStatus(pot.index, current);

  const times = snapshot.readings.map((reading) => reading.recordedAt);
  const series = [
    {
      label: pot.name,
      color: pot.color,
      values: snapshot.readings.map(
        (reading) => reading.electrodeMv[pot.index] ?? Number.NaN,
      ),
    },
  ];

  return (
    <div>
      <Link
        href="/"
        className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-ink"
      >
        <ArrowLeftIcon className="size-4" />
        Panele dön
      </Link>

      <PageHeader
        title={pot.name}
        description="Bakır/çinko elektrot çifti · milivolt"
      >
        <RangeTabs active={range} basePath={`/pots/${pot.index + 1}`} />
      </PageHeader>

      {latest === null ? (
        <EmptyState
          title="Bu saksı için ölçüm yok"
          description={`Son ${rangeLabel} içinde ${pot.name} kaydı bulunamadı. Cihaz bağlanıp ölçüm gönderdiğinde grafik ve istatistikler burada görünür.`}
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
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat
              label="Güncel"
              value={formatMv(current)}
              unit="mV"
              hint={`Son ölçüm: ${formatDateTime(latest.recordedAt)}`}
            />
            <Stat
              label="Ortalama"
              value={formatMv(average)}
              unit="mV"
              hint={`Son ${rangeLabel} · kova ortalaması`}
            />
            <Stat
              label="En düşük"
              value={formatMv(lowest)}
              unit="mV"
              hint={`Son ${rangeLabel} · kova ortalaması`}
            />
            <Stat
              label="En yüksek"
              value={formatMv(highest)}
              unit="mV"
              hint={`Son ${rangeLabel} · kova ortalaması`}
            />
          </div>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
              <h2 className="text-sm font-semibold text-ink">Gerilim seyri</h2>
              <p className="text-xs text-muted">
                Son {rangeLabel} · mV
              </p>
            </div>
            <div className="px-4 py-4 sm:px-5">
              <MultiLineChart
                times={times}
                series={series}
                ariaLabel={`${pot.name} elektrot gerilimi, son ${rangeLabel} (mV)`}
                dayAxis={range >= 10080}
              />
            </div>
          </Card>

          <section className="rounded-xl border border-line bg-subtle px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink">Beklenen bant</h2>
              {current !== null ? (
                <Pill tone={status === "ok" ? "ok" : "warn"}>
                  {STATUS_LABELS[status]} · {pot.band[0]}–{pot.band[1]} mV
                </Pill>
              ) : (
                <Pill tone="neutral">
                  {pot.band[0]}–{pot.band[1]} mV
                </Pill>
              )}
            </div>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
              {pot.name} için referans bant {pot.band[0]}–{pot.band[1]} mV.
              Ölçüm bandın dışına çıkarsa bunu bir kontrol işareti olarak
              değerlendirin: toprak kurumuş, elektrot teması gevşemiş veya
              kablo/klips oksitlenmiş olabilir. Bantlar başlangıç değeridir; her
              saksı için ayrı kalibrasyon gerekir.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}

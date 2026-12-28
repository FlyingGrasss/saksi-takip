import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { electrodesHref } from "@/app/electrodes/forms";
import { formatCalendarDay, type PotOption } from "@/app/watering/forms";
import { MultiLineChart } from "@/components/chart";
import { ArrowLeftIcon } from "@/components/icons";
import { RangeTabs, parseRangeMinutes } from "@/components/range-tabs";
import { Card, EmptyState, PageHeader, Stat } from "@/components/ui";
import {
  RANGE_OPTIONS,
  formatDateTime,
  formatMv,
} from "@/lib/format";
import { ELECTRODE_POSITIONS } from "@/lib/electrodes/contracts";
import { listElectrodes } from "@/lib/electrodes/electrodes";
import { getEditorSession } from "@/lib/editor/guard";
import { getPot, safeErrorCode } from "@/lib/experiment/pots";
import { getWeightPage, parsePageParam } from "@/lib/experiment/weights";
import { potByIndex } from "@/lib/pots";
import { getSnapshot } from "@/lib/readings";
import type { RangeMinutes, Snapshot } from "@/lib/types";
import { resolveViewMode } from "@/lib/view-mode";
import { getPotWateringTotals, getWateringPage } from "@/lib/watering/waterings";
import {
  ProfileSection,
  SectionError,
  WateringsSection,
  WateringsSkeleton,
  WeightsSection,
} from "./sections";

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

type PotChannel = NonNullable<ReturnType<typeof potFromParam>>;

type Loaded<T> = { ok: true; data: T } | { ok: false };

/** Sections fail on their own, so a missing table cannot hide the charts. */
async function load<T>(section: string, read: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    console.error(`[pots] ${section} read failed`, { code: safeErrorCode(error) });
    return { ok: false };
  }
}

export default async function PotPage({ params, searchParams }: PotPageProps) {
  await connection();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const pot = potFromParam(id);
  // Checked before anything streams, so an unknown pot still answers 404.
  if (!pot) notFound();

  return (
    <div>
      <Link
        href="/"
        className="mb-3 inline-flex items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-ink"
      >
        <ArrowLeftIcon className="size-4" />
        Panele dön
      </Link>
      <Suspense fallback={<PotSkeleton />}>
        <PotContent
          pot={pot}
          range={parseRangeMinutes(query.minutes, 1440)}
          weightPage={parsePageParam(query.tartim)}
          wateringPage={parsePageParam(query.sulama)}
        />
      </Suspense>
    </div>
  );
}

function PotSkeleton() {
  return (
    <div role="status">
      <span className="sr-only">Saksı bilgileri yükleniyor…</span>
      <div aria-hidden="true" className="space-y-6 motion-safe:animate-pulse">
        <div className="h-14 max-w-xs rounded-xl bg-subtle" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((item) => (
            <div key={item} className="h-24 rounded-xl bg-subtle" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-subtle" />
        <div className="h-72 rounded-xl bg-subtle" />
      </div>
    </div>
  );
}

async function PotContent({
  pot,
  range,
  weightPage,
  wateringPage,
}: {
  pot: PotChannel;
  range: RangeMinutes;
  weightPage: number;
  wateringPage: number;
}) {
  const id = pot.index + 1;
  const mode = await resolveViewMode();
  const live = mode === "live";

  const [snapshot, editor, profile, weights] = await Promise.all([
    load("snapshot", () => getSnapshot(range, mode)),
    live ? getEditorSession() : null,
    live
      ? load("profile", async () => getPot((await import("@/lib/db")).prisma, id))
      : null,
    live
      ? load("weights", async () =>
          getWeightPage((await import("@/lib/db")).prisma, id, weightPage),
        )
      : null,
  ]);

  const csrfToken = editor?.csrfToken ?? null;
  // Demo view uses the generic name. A failed profile read shows the channel,
  // because the real label is unknown then.
  let title: string = pot.name;
  if (profile) {
    title = profile.ok
      ? (profile.data.name ?? `${profile.data.number}. Saksı`)
      : `Elektrot kanalı ${id}`;
  }

  return (
    <>
      <PageHeader
        title={title}
        description={`Elektrot kanalı ${id} · bakır/çinko elektrot çifti, milivolt`}
      >
        <RangeTabs active={range} basePath={`/pots/${id}`} />
      </PageHeader>

      <div className="space-y-6">
        {live ? null : (
          <p className="rounded-xl border border-info-line bg-info-surface px-4 py-3 text-sm text-info">
            <span className="font-medium">Demo verisi.</span> Saksı profili, fotoğraf, tartımlar
            ve sulamalar yalnızca canlı görünümde yer alır.
          </p>
        )}

        {snapshot.ok ? (
          <ElectrodeSection pot={pot} title={title} range={range} snapshot={snapshot.data} />
        ) : (
          <SectionError title="Elektrot ölçümleri" message="Ölçümler yüklenemedi." />
        )}

        {/* Current weight comes from the weigh-ins, so the profile needs both reads. */}
        {profile && weights ? (
          profile.ok && weights.ok ? (
            <ProfileSection
              pot={profile.data}
              title={title}
              latest={weights.data.latest}
              csrfToken={csrfToken}
            />
          ) : (
            <SectionError title="Saksı profili" message="Saksı profili yüklenemedi." />
          )
        ) : null}

        {live ? (
          <Suspense
            fallback={
              <div
                role="status"
                className="h-32 rounded-xl border border-line bg-subtle motion-safe:animate-pulse"
              >
                <span className="sr-only">Elektrot kayıtları yükleniyor…</span>
              </div>
            }
          >
            <CurrentElectrodes potId={id} />
          </Suspense>
        ) : null}

        {weights ? (
          weights.ok ? (
            <WeightsSection
              potId={id}
              weights={weights.data}
              minutes={range}
              wateringPage={wateringPage}
              csrfToken={csrfToken}
            />
          ) : (
            <SectionError title="Tartımlar" message="Tartımlar yüklenemedi." />
          )
        ) : null}

        {live ? (
          <Suspense fallback={<WateringsSkeleton />}>
            <PotWaterings
              pot={{
                id,
                label: title,
                suggestion:
                  weights?.ok && weights.data.latest
                    ? {
                        grams: weights.data.latest.grams,
                        measuredAt: weights.data.latest.measuredAt,
                      }
                    : null,
              }}
              range={range}
              weightPage={weightPage}
              wateringPage={wateringPage}
              csrfToken={csrfToken}
            />
          </Suspense>
        ) : null}
      </div>
    </>
  );
}

/** The fitted electrodes in short; details and history are on their own page. */
async function CurrentElectrodes({ potId }: { potId: number }) {
  const result = await load("electrodes", async () =>
    listElectrodes((await import("@/lib/db")).prisma, { potId, currentOnly: true }),
  );
  if (!result.ok) {
    return <SectionError title="Takılı elektrotlar" message="Elektrot kayıtları yüklenemedi." />;
  }
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <h2 className="text-sm font-semibold text-ink">Takılı elektrotlar</h2>
        <Link
          href={electrodesHref(potId)}
          className="inline-flex h-10 items-center rounded-lg border border-line bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:border-line-hover"
        >
          Ayrıntılar ve geçmiş
        </Link>
      </div>
      <dl className="space-y-1.5 px-4 py-4 text-sm sm:px-5">
        {ELECTRODE_POSITIONS.map((position) => {
          const entry = result.data.find((item) => item.position === position);
          return (
            <div key={position} className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 text-muted">{position} konumu</dt>
              <dd className="min-w-0 text-right font-medium text-ink [overflow-wrap:anywhere]">
                {entry
                  ? `${entry.material} · ${formatCalendarDay(entry.fittedOn)} tarihinde takıldı`
                  : "Takılı elektrot kaydı yok"}
              </dd>
            </div>
          );
        })}
      </dl>
    </Card>
  );
}

/** Streams after the rest, so slow or missing watering tables hold nothing back. */
async function PotWaterings({
  pot,
  range,
  weightPage,
  wateringPage,
  csrfToken,
}: {
  pot: PotOption;
  range: RangeMinutes;
  weightPage: number;
  wateringPage: number;
  csrfToken: string | null;
}) {
  const result = await load("waterings", async () => {
    const { prisma } = await import("@/lib/db");
    const [waterings, totals] = await Promise.all([
      getWateringPage(prisma, pot.id, wateringPage),
      getPotWateringTotals(prisma),
    ]);
    return { waterings, total: totals.find((row) => row.potId === pot.id) };
  });
  if (!result.ok) {
    return <SectionError title="Sulamalar" message="Sulama kayıtları yüklenemedi." />;
  }
  return (
    <WateringsSection
      pot={pot}
      waterings={result.data.waterings}
      total={result.data.total}
      minutes={range}
      weightPage={weightPage}
      csrfToken={csrfToken}
    />
  );
}

function ElectrodeSection({
  pot,
  title,
  range,
  snapshot,
}: {
  pot: PotChannel;
  title: string;
  range: RangeMinutes;
  snapshot: Snapshot;
}) {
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

  const times = snapshot.readings.map((reading) => reading.recordedAt);
  const series = [
    {
      label: title,
      color: pot.color,
      values: snapshot.readings.map(
        (reading) => reading.electrodeMv[pot.index] ?? Number.NaN,
      ),
    },
  ];

  if (latest === null) {
    return (
      <EmptyState
        title="Bu saksı için ölçüm yok"
        description={`Son ${rangeLabel} içinde ${title} kaydı bulunamadı. Cihaz bağlanıp ölçüm gönderdiğinde grafik ve istatistikler burada görünür.`}
      >
        <Link
          href="/setup"
          className="inline-flex items-center rounded-xl border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-subtle"
        >
          Kuruluma git
        </Link>
      </EmptyState>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          label="Güncel"
          value={formatMv(current)}
          unit="mV"
          hint={`${current === 0 ? "Elektrot okunamadı" : "Son ölçüm"}: ${formatDateTime(latest.recordedAt)}`}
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
            ariaLabel={`${title} elektrot gerilimi, son ${rangeLabel} (mV)`}
            dayAxis={range >= 10080}
            secondAxis={range < 60}
          />
        </div>
      </Card>

    </div>
  );
}

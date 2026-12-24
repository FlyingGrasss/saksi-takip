import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Card, DemoBanner, PageHeader } from "@/components/ui";
import {
  CACHE_SECONDS,
  MAX_WATERINGS,
  MAX_WEIGH_INS,
  loadAnalysis,
  type Analysis,
  type AnalysisPot,
  type Bucket,
  type Waterings,
} from "@/lib/analysis/data";
import { RANGE_PRESETS, toIstanbulInput, type AnalysisRange } from "@/lib/analysis/range";
import { groupMeans } from "@/lib/analysis/series";
import { describe, linearFit } from "@/lib/analysis/stats";
import { WATERING_GAP_MINUTES, WATERING_WINDOW_MINUTES } from "@/lib/analysis/waterings";
import {
  MIN_LOSS_INTERVAL_MINUTES,
  PAIR_WINDOW_MINUTES,
  dailyWaterLoss,
  pairWeightsWithVoltage,
} from "@/lib/analysis/weights";
import { cn } from "@/lib/cn";
import { MOISTURE_GROUPS, MOISTURE_GROUP_LABELS } from "@/lib/experiment/contracts";
import { POTS } from "@/lib/pots";
import { resolveViewMode, type ViewMode } from "@/lib/view-mode";
import { ChartCard, type ChartPoint } from "./chart-card";
import { DescriptionTable, FitTable, WateringTable } from "./tables";

export const metadata: Metadata = {
  title: "Bilimsel analiz",
  description: "Gerilim, nem, sıcaklık ve ağırlık karşılaştırmaları",
};

const NO_READINGS = "Seçilen aralıkta ölçüm yok.";
const GROUP_COLORS = { LOW: "#b45309", MEDIUM: "#166534", HIGH: "#1d4ed8" };

type Channel = { key: string; id: number; label: string; color: string };
type Shared = {
  period: [number, number];
  periodText: string;
  source: string;
  bucketText: string;
  fileOf: (name: string) => string;
};

const round = (value: number) => Math.round(value * 10_000) / 10_000;
const displayTime = (at: number) => {
  const [date, time] = toIstanbulInput(at).split("T");
  return `${date.split("-").reverse().join(".")} ${time}`;
};

function channelsOf(pots: AnalysisPot[]): Channel[] {
  return POTS.map(({ index, name, color }) => {
    const pot = pots.find((item) => item.id === index + 1);
    const label = pot ? (pot.name ? `${pot.number}. ${pot.name}` : `${pot.number}. Saksı`) : name;
    return { key: `pot-${index + 1}`, id: index + 1, label, color };
  });
}

function Notice({ tone = "neutral", children }: { tone?: "neutral" | "danger"; children: string }) {
  return (
    <p
      role={tone === "danger" ? "alert" : undefined}
      className={cn(
        "rounded-xl border px-4 py-3 text-sm",
        tone === "danger"
          ? "border-[#f3cfcf] bg-[#fdf2f2] text-[#b91c1c]"
          : "border-line bg-subtle text-muted",
      )}
    >
      {children}
    </p>
  );
}

function RangeFilter({ range }: { range: AnalysisRange }) {
  const inputClass =
    "mt-1 block h-10 w-full min-w-0 rounded-lg border border-line bg-surface px-3 text-base text-ink transition-colors hover:border-[#a1a1aa]";
  return (
    <Card className="mb-6 px-4 py-4 sm:px-5">
      <nav aria-label="Hızlı aralık seçimi">
        <ul className="flex flex-wrap gap-2">
          {RANGE_PRESETS.map((preset) => (
            <li key={preset.key}>
              <Link
                href={`/analysis?range=${preset.key}`}
                aria-current={preset.key === range.preset ? "true" : undefined}
                className={cn(
                  "inline-flex min-h-9 items-center rounded-lg border px-3 text-xs font-medium transition-colors",
                  preset.key === range.preset
                    ? "border-ink bg-subtle text-ink"
                    : "border-line text-muted hover:border-[#a1a1aa] hover:text-ink",
                )}
              >
                {preset.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {/* The key resets the uncontrolled inputs when a quick choice is opened. */}
      <form
        key={`${range.from}-${range.to}`}
        action="/analysis"
        method="get"
        className="mt-4 grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"
      >
        <label className="min-w-0 text-xs font-medium text-muted">
          Başlangıç (İstanbul)
          <input
            type="datetime-local"
            name="from"
            required
            defaultValue={toIstanbulInput(range.from)}
            className={inputClass}
          />
        </label>
        <label className="min-w-0 text-xs font-medium text-muted">
          Bitiş (İstanbul)
          <input
            type="datetime-local"
            name="to"
            required
            defaultValue={toIstanbulInput(range.to)}
            className={inputClass}
          />
        </label>
        <button
          type="submit"
          className="h-10 rounded-lg bg-ink px-4 text-sm font-medium text-white transition-colors hover:bg-[#3f3f46]"
        >
          Uygula
        </button>
      </form>
      {range.error ? (
        <p role="alert" className="mt-3 text-sm text-[#b91c1c]">
          {range.error}
        </p>
      ) : null}
    </Card>
  );
}

function SensorScatter({
  buckets,
  channels,
  sensor,
  title,
  xLabel,
  csvColumn,
  file,
  shared,
}: {
  buckets: Bucket[];
  channels: Channel[];
  sensor: "soilMoisture" | "soilTempC";
  title: string;
  xLabel: string;
  csvColumn: string;
  file: string;
  shared: Shared;
}) {
  const rows = channels.map((channel) => {
    const points = buckets.flatMap((bucket): ChartPoint[] => {
      const x = bucket[sensor];
      const y = bucket.mv[channel.id - 1];
      return x === null || y === null ? [] : [[x, y, bucket.at]];
    });
    return { ...channel, points, result: linearFit(points) };
  });
  const series = rows.map(({ key, label, color, points, result }) => ({
    key,
    label,
    color,
    points: points.map(([x, y, t]): ChartPoint => [round(x), round(y), t]),
    fit: result.fit,
  }));

  return (
    <ChartCard
      kind="scatter"
      title={title}
      description={`Her nokta ${shared.bucketText}. ${xLabel} tek ortak sensörden gelir, saksıya özel değildir. Çizgi: doğrusal regresyon.`}
      summaryTitle={`${title}, gerilim mV`}
      series={series}
      xLabel={xLabel}
      yLabel="Gerilim (mV)"
      csvColumns={[csvColumn, "gerilim_mv"]}
      fileName={shared.fileOf(file)}
      period={shared.period}
      periodText={shared.periodText}
      source={shared.source}
      emptyText={NO_READINGS}
    >
      <FitTable caption={`${title} istatistikleri`} rows={rows} />
    </ChartCard>
  );
}

function ElectrodeCharts({
  buckets,
  channels,
  bucketMinutes,
  shared,
}: {
  buckets: Bucket[];
  channels: Channel[];
  bucketMinutes: number;
  shared: Shared;
}) {
  const total = buckets.reduce((sum, bucket) => sum + bucket.n, 0);
  const series = channels.map(({ key, id, label, color }) => ({
    key,
    label,
    color,
    points: buckets.flatMap(({ at, mv }): ChartPoint[] => {
      const value = mv[id - 1];
      return value === null ? [] : [[at, round(value), at]];
    }),
  }));
  const sensors = [
    { key: "soilMoisture", label: "Toprak nemi (%)" },
    { key: "soilTempC", label: "Toprak sıcaklığı (°C)" },
    { key: "airTempC", label: "Hava sıcaklığı (°C)" },
    { key: "airHumidity", label: "Hava nemi (%)" },
  ] as const;

  return (
    <>
      <ChartCard
        kind="line"
        title="Zamana göre gerilim"
        description={`Altı saksı birlikte. Her nokta ${shared.bucketText}.`}
        summaryTitle="Zamana göre gerilim, mV"
        series={series}
        xLabel="Zaman (İstanbul)"
        yLabel="Gerilim (mV)"
        csvColumns={["", "gerilim_mv"]}
        fileName={shared.fileOf("gerilim-zaman")}
        period={shared.period}
        periodText={shared.periodText}
        source={shared.source}
        maxGapMs={bucketMinutes * 60_000 * 2.5}
        emptyText={NO_READINGS}
      >
        <DescriptionTable
          caption="Saksı gerilimi istatistikleri (mV)"
          rows={channels.map(({ key, id, label }) => ({
            key,
            label,
            stats: describe(buckets.map((bucket) => bucket.mv[id - 1])),
            zeros: {
              count: buckets.reduce((sum, bucket) => sum + bucket.zeros[id - 1], 0),
              total,
            },
          }))}
        />
        <p className="mt-2 text-xs text-muted">
          0 mV, bağlı olmayan bir sensör anlamına gelebilir. Bu ölçümler çıkarılmadı, ortalamalara
          dahildir.
        </p>
        <DescriptionTable
          caption="Ortak sensör istatistikleri"
          rows={sensors.map(({ key, label }) => ({
            key,
            label,
            stats: describe(buckets.map((bucket) => bucket[key])),
          }))}
        />
      </ChartCard>

      <SensorScatter
        buckets={buckets}
        channels={channels}
        sensor="soilMoisture"
        title="Toprak nemi ve gerilim"
        xLabel="Toprak nemi (%)"
        csvColumn="toprak_nemi_yuzde"
        file="nem-gerilim"
        shared={shared}
      />
      <SensorScatter
        buckets={buckets}
        channels={channels}
        sensor="soilTempC"
        title="Toprak sıcaklığı ve gerilim"
        xLabel="Toprak sıcaklığı (°C)"
        csvColumn="toprak_sicakligi_c"
        file="sicaklik-gerilim"
        shared={shared}
      />
    </>
  );
}

type ReadyExperiment = Extract<Analysis["experiment"], { status: "ready" }>;

function GroupChart({
  buckets,
  pots,
  bucketMinutes,
  shared,
}: {
  buckets: Bucket[];
  pots: AnalysisPot[];
  bucketMinutes: number;
  shared: Shared;
}) {
  const groups = MOISTURE_GROUPS.map((group) => {
    const members = pots.filter((pot) => pot.moistureGroup === group);
    const means = groupMeans(buckets, members.map((pot) => pot.id));
    const points = means.map(({ at, mean, pots: count }): ChartPoint => [at, mean, at, count]);
    const counts = means.map((item) => item.pots);
    const [fewest, most] = [Math.min(...counts), Math.max(...counts)];
    const contributed =
      counts.length === 0 ? "0" : fewest === most ? `${most}` : `${fewest}-${most}`;
    return {
      key: group,
      label: `${MOISTURE_GROUP_LABELS[group]} (${contributed} saksı)`,
      color: GROUP_COLORS[group],
      points,
      stats: describe(points.map((point) => point[1])),
    };
  });
  const unassigned = pots.filter((pot) => pot.moistureGroup === null).length;
  const series = groups.map(({ key, label, color, points }) => ({
    key,
    label,
    color,
    points: points.map(([x, y, ...rest]): ChartPoint => [x, round(y), ...rest]),
  }));

  return (
    <ChartCard
      kind="line"
      title="Deney gruplarının karşılaştırması"
      description={`Gruptaki saksıların ortalama gerilimi, bugünkü grup atamalarına göre. Her nokta ${shared.bucketText}. Parantez içinde, noktalara katkı veren en az ve en çok saksı sayısı yazar.${
        unassigned > 0 ? ` Grubu seçilmemiş ${unassigned} saksı dahil değil.` : ""
      }`}
      summaryTitle="Deney gruplarının ortalama gerilimi, mV"
      series={series}
      xLabel="Zaman (İstanbul)"
      yLabel="Gerilim (mV)"
      csvColumns={["", "ortalama_gerilim_mv"]}
      extraColumns={["katki_veren_saksi"]}
      fileName={shared.fileOf("deney-gruplari")}
      period={shared.period}
      periodText={shared.periodText}
      source={shared.source}
      maxGapMs={bucketMinutes * 60_000 * 2.5}
      emptyText={
        unassigned === pots.length ? "Saksılara henüz deney grubu atanmadı." : NO_READINGS
      }
    >
      <DescriptionTable caption="Deney grubu gerilimi istatistikleri (mV)" rows={groups} />
    </ChartCard>
  );
}

function WeightCharts({
  experiment,
  channels,
  shared,
}: {
  experiment: ReadyExperiment;
  channels: Channel[];
  shared: Shared;
}) {
  const { weighIns, waterings } = experiment;
  const { pairs, dropped } = pairWeightsWithVoltage(weighIns, experiment.weighInVoltages);
  // Without every watering, a drop in weight cannot be called water loss.
  const wateringsKnown = waterings.status === "ready" && !waterings.truncated;
  const loss = dailyWaterLoss(weighIns, waterings.status === "ready" ? waterings.events : []);
  const lossText = wateringsKnown
    ? {
        title: "Günlük su kaybı",
        axis: "Su kaybı (g/gün)",
        column: "su_kaybi_g_gun",
        file: "gunluk-su-kaybi",
        note: "",
      }
    : {
        title: "Günlük net ağırlık değişimi",
        axis: "Net azalma (g/gün)",
        column: "net_agirlik_azalmasi_g_gun",
        file: "gunluk-net-agirlik-degisimi",
        note: " Sulama kayıtları eksik veya okunamadı, bu yüzden değerler su kaybı sayılamaz. Pozitif değer azalmadır.",
      };

  const pairRows = channels.map((channel) => {
    const points = pairs
      .filter((pair) => pair.potId === channel.id)
      .map(({ grams, mv, at, n }): ChartPoint => [grams, mv, at, n]);
    return { ...channel, points, result: linearFit(points) };
  });
  const pairSeries = pairRows.map(({ key, label, color, points, result }) => ({
    key,
    label,
    color,
    points: points.map(([x, y, ...rest]): ChartPoint => [x, round(y), ...rest]),
    fit: result.fit,
  }));
  const lossSeries = channels.map(({ key, id, label, color }) => ({
    key,
    label,
    color,
    points: loss.intervals
      .filter((interval) => interval.potId === id)
      .map(({ from, to, gramsPerDay }): ChartPoint => [from, round(gramsPerDay), to]),
  }));

  return (
    <>
      {experiment.truncated ? (
        <Notice>{`Bu aralıkta ${MAX_WEIGH_INS} kayıttan fazla tartım var. Yalnızca en yeni ${MAX_WEIGH_INS} tartım kullanıldı.`}</Notice>
      ) : null}
      <ChartCard
        kind="scatter"
        title="Ağırlık ve gerilim"
        description={`Her tartım, aynı saksının tartımdan ${PAIR_WINDOW_MINUTES} dakika öncesi ile sonrası arasındaki ham ölçümlerinin ortalama gerilimiyle eşleştirildi. Bu pencerede ölçümü olmayan ${dropped} tartım çıkarıldı.`}
        summaryTitle="Ağırlık (g) ve gerilim (mV)"
        series={pairSeries}
        xLabel="Ağırlık (g)"
        yLabel="Gerilim (mV)"
        csvColumns={["agirlik_g", "gerilim_mv"]}
        extraColumns={["gerilim_olcum_sayisi"]}
        fileName={shared.fileOf("agirlik-gerilim")}
        period={shared.period}
        periodText={shared.periodText}
        source={shared.source}
        emptyText={
          weighIns.length === 0
            ? "Seçilen aralıkta tartım yok."
            : "Tartımların yakınında gerilim ölçümü yok."
        }
      >
        <FitTable caption="Ağırlık ve gerilim istatistikleri" rows={pairRows} />
        <DescriptionTable
          caption="Tartım istatistikleri (g)"
          rows={channels.map(({ key, id, label }) => ({
            key,
            label: `${label}, ağırlık (g)`,
            stats: describe(weighIns.filter((w) => w.potId === id).map((w) => w.grams)),
          }))}
        />
      </ChartCard>

      <ChartCard
        kind="segment"
        title={lossText.title}
        description={`Aynı saksının ardışık iki tartımı arasındaki ağırlık azalması, 24 saate oranlandı. Her çizgi bir tartım aralığıdır. Çıkarılan aralıklar: kayıtlı sulama içeren ${loss.watered}, ağırlığın arttığı ${loss.increases} (kaydedilmemiş sulama veya düzeltme olabilir), ${MIN_LOSS_INTERVAL_MINUTES} dakikadan kısa ${loss.tooShort}.${lossText.note}`}
        summaryTitle={`${lossText.title}, gram/gün`}
        series={lossSeries}
        xLabel="Zaman (İstanbul)"
        yLabel={lossText.axis}
        csvColumns={["", lossText.column]}
        fileName={shared.fileOf(lossText.file)}
        period={shared.period}
        periodText={shared.periodText}
        source={shared.source}
        emptyText="Aynı saksının seçilen aralıkta art arda en az iki uygun tartımı gerekir."
      >
        <DescriptionTable
          caption={`${lossText.title} istatistikleri (g/gün)`}
          rows={lossSeries.map(({ key, label, points }) => ({
            key,
            label,
            stats: describe(points.map((point) => point[1])),
          }))}
        />
      </ChartCard>
    </>
  );
}

function WateringChart({
  waterings,
  channels,
  shared,
}: {
  waterings: Waterings;
  channels: Channel[];
  shared: Shared;
}) {
  if (waterings.status === "missing") {
    return (
      <Notice>
        Sulama tablosu henüz kurulmadı. Sulama öncesi ve sonrası karşılaştırması kurulumdan sonra
        görünür.
      </Notice>
    );
  }
  if (waterings.status === "error" || !waterings.comparison) {
    return (
      <Notice tone="danger">
        Sulama öncesi ve sonrası gerilim karşılaştırması yüklenemedi. Sayfayı yenileyin.
      </Notice>
    );
  }

  const { comparisons, overlapping, withoutReadings, unfinished } = waterings.comparison;
  const series = channels.map(({ key, id, label, color }) => ({
    key,
    label,
    color,
    points: comparisons
      .filter((item) => item.potId === id)
      .map(({ at, before, after, difference }): ChartPoint => [
        at,
        round(difference),
        at,
        round(before.mv),
        before.n,
        round(after.mv),
        after.n,
      ]),
  }));

  return (
    <>
      {waterings.truncated ? (
        <Notice>{`Bu aralıkta çok fazla sulama kaydı var. Yalnızca en yeni ${MAX_WATERINGS} kayıt okundu.`}</Notice>
      ) : null}
      <ChartCard
        kind="event"
        title="Sulama öncesi ve sonrası gerilim"
        description={`Her nokta bir sulamadır: sonraki ${WATERING_WINDOW_MINUTES} dakikanın ortalama gerilimi eksi önceki ${WATERING_WINDOW_MINUTES} dakikanınki. Sulamaya ${WATERING_GAP_MINUTES} dakikadan yakın ölçümler iki tarafta da kullanılmadı. Atlanan sulamalar: aynı saksının yakın başka sulaması olan ${overlapping}, bir tarafında ölçüm olmayan ${withoutReadings}, üzerinden henüz ${WATERING_WINDOW_MINUTES} dakika geçmeyen ${unfinished}. Fark, nedenin sulama olduğunu göstermez.`}
        summaryTitle="Sulama sonrası ve öncesi gerilim farkı, mV"
        series={series}
        xLabel="Zaman (İstanbul)"
        yLabel="Fark (mV)"
        csvColumns={["", "fark_mv"]}
        extraColumns={["once_mv", "once_olcum_sayisi", "sonra_mv", "sonra_olcum_sayisi"]}
        fileName={shared.fileOf("sulama-gerilim")}
        period={shared.period}
        periodText={shared.periodText}
        source={shared.source}
        emptyText={
          overlapping + withoutReadings + unfinished > 0
            ? "Seçilen aralıktaki sulamaların hiçbiri karşılaştırmaya uygun değil."
            : "Seçilen aralıkta sulama kaydı yok."
        }
      >
        {comparisons.length > 0 ? (
          <>
            <WateringTable
              caption="Sulama öncesi ve sonrası ortalama gerilim"
              rows={comparisons.map((comparison) => ({
                label: channels[comparison.potId - 1].label,
                time: displayTime(comparison.at),
                comparison,
              }))}
            />
            <DescriptionTable
              caption="Sulama gerilim farkı istatistikleri (mV)"
              rows={series.map(({ key, label, points }) => ({
                key,
                label,
                stats: describe(points.map((point) => point[1])),
              }))}
            />
          </>
        ) : null}
      </ChartCard>
    </>
  );
}

function ExperimentCharts({
  analysis: { buckets, bucketMinutes, experiment },
  channels,
  shared,
}: {
  analysis: Analysis;
  channels: Channel[];
  shared: Shared;
}) {
  if (experiment.status === "demo") {
    return (
      <Notice>
        Deney grupları, ağırlık, su kaybı ve sulama öncesi/sonrası karşılaştırması demo görünümünde
        gösterilmez. Bunlar gerçek saksı, tartım ve sulama kayıtlarını kullanır.
      </Notice>
    );
  }
  if (experiment.status === "missing") {
    return (
      <Notice>
        Deney tabloları henüz kurulmadı. Grup, ağırlık ve su kaybı grafikleri kurulumdan sonra
        görünür.
      </Notice>
    );
  }
  if (experiment.status === "error") {
    return (
      <Notice tone="danger">
        Saksı ve tartım kayıtları yüklenemedi. Grup, ağırlık ve su kaybı grafikleri gösterilemiyor.
        Sayfayı yenileyin.
      </Notice>
    );
  }
  return (
    <>
      {buckets ? (
        <GroupChart
          buckets={buckets}
          pots={experiment.pots}
          bucketMinutes={bucketMinutes}
          shared={shared}
        />
      ) : null}
      <WeightCharts experiment={experiment} channels={channels} shared={shared} />
      <WateringChart waterings={experiment.waterings} channels={channels} shared={shared} />
    </>
  );
}

function Method({ mode, bucketMinutes }: { mode: ViewMode; bucketMinutes: number }) {
  return (
    <Card className="px-4 py-4 sm:px-5">
      <h2 className="text-sm font-semibold text-ink">Sonuçları okurken</h2>
      <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm text-muted">
        <li>
          Toprak nemi ve toprak sıcaklığı tek bir ortak sensörden gelir. Her saksının kendi nemini
          göstermez.
        </li>
        <li>
          {mode === "demo"
            ? `Demo verisi yapaydır: ${bucketMinutes} dakikada bir örnek üretilir.`
            : `Sensör istatistikleri ham ölçümlerden değil, ${bucketMinutes} dakikalık ortalamalardan hesaplanır. n, ortalama sayısıdır.`}
        </li>
        <li>
          Art arda gelen ölçümler birbirinden bağımsız değildir. Bu yüzden p değeri verilmez.
        </li>
        <li>Korelasyon ve regresyon birlikte değişimi özetler, neden-sonuç göstermez.</li>
        <li>
          Üçten az değer varsa istatistikler, değerler hiç değişmiyorsa korelasyon ve regresyon
          “Yetersiz veri” olarak gösterilir. Hiç değişmeyen değerlerin standart sapması 0’dır.
        </li>
        {mode === "live" ? (
          <li>Sonuçlar en fazla {CACHE_SECONDS} saniye eski olabilir.</li>
        ) : null}
      </ul>
    </Card>
  );
}

export default async function AnalysisPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const [query, mode] = await Promise.all([searchParams, resolveViewMode()]);
  const analysis = await loadAnalysis(query, mode);
  const { range, buckets, bucketMinutes, experiment } = analysis;

  const demo = mode === "demo";
  const channels = channelsOf(experiment.status === "ready" ? experiment.pots : []);
  const fileStamp = `${toIstanbulInput(range.from)}_${toIstanbulInput(range.to)}`.replace(/[:]/g, "");
  const shared: Shared = {
    period: [range.from, range.to],
    periodText: `${displayTime(range.from)} - ${displayTime(range.to)} (İstanbul)`,
    source: demo ? "Demo verisi" : "Canlı ölçüm",
    bucketText: demo ? "bir demo örneğidir" : `${bucketMinutes} dakikalık ortalamadır`,
    fileOf: (name) => `${demo ? "demo-" : ""}${name}-${fileStamp}`,
  };

  return (
    <div>
      <PageHeader
        title="Bilimsel analiz"
        description="Gerilim, nem, sıcaklık ve ağırlık karşılaştırmaları"
      />
      {demo ? <DemoBanner /> : null}
      <RangeFilter range={range} />
      <p className="mb-4 text-xs text-muted">
        {shared.source} · {shared.periodText}
      </p>

      {/* The key drops hidden series and measured widths of the previous range. */}
      <div key={`${mode}-${fileStamp}`} className="space-y-6">
        {buckets ? (
          <ElectrodeCharts
            buckets={buckets}
            channels={channels}
            bucketMinutes={bucketMinutes}
            shared={shared}
          />
        ) : (
          <Notice tone="danger">
            Sensör ölçümleri yüklenemedi. Sayfayı yenileyin veya daha kısa bir aralık seçin.
          </Notice>
        )}
        <ExperimentCharts analysis={analysis} channels={channels} shared={shared} />
        <Method mode={mode} bucketMinutes={bucketMinutes} />
      </div>
    </div>
  );
}

import type { CalibrationTrial, Prisma, PrismaClient } from "@/generated/prisma/client";
import { calibrationGroups } from "@/lib/calibration/stats";
import { toTrialDto } from "@/lib/calibration/trials";
import { massLoss } from "@/lib/electrodes/contracts";
import { listElectrodeChanges } from "@/lib/electrodes/electrodes";
import { toCorrectionDto } from "@/lib/experiment/audit";
import { addDays, istanbulDay } from "@/lib/experiment/calendar";
import { labParameterLabel } from "@/lib/experiment/contracts";
import { sampleLabels, sampleOf } from "@/lib/experiment/lab";
import { safeErrorCode } from "@/lib/experiment/pots";
import { getDailyCoverage, type CoverageGroup, type CoverageState } from "@/lib/journal/coverage";
import { deviceId } from "@/lib/readings";
import { getExperimentSettings } from "@/lib/settings/store";
import { trialFlow } from "@/lib/watering/flow";
import type { ReportPeriod } from "./period";
import type { Cell, Report, SectionData, SectionInfo } from "./table";

// Server only. The client is a parameter, so tests can use a throwaway database.
// Callers skip all of this in demo view.

type Tx = Prisma.TransactionClient;

const QUERY_TIMEOUT_MS = 8_000;
const MAX_RECORDS = 500;
/** Long texts, or up to 60 rows for one lab result. */
const MAX_LONG_RECORDS = 100;

/** SET LOCAL lasts for this transaction only, which the pooler does support. */
function withTimeout<T>(prisma: PrismaClient, query: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${QUERY_TIMEOUT_MS}`);
      return query(tx);
    },
    { maxWait: QUERY_TIMEOUT_MS, timeout: QUERY_TIMEOUT_MS + 2_000 },
  );
}

type Context = {
  prisma: PrismaClient;
  period: ReportPeriod;
  now: Date;
  /** Current pot numbers and names; null is the common sample. */
  sample: (potId: number | null) => string;
};
type Section = SectionInfo & { load: (context: Context) => Promise<SectionData> };

const all = (rows: Cell[][]): SectionData => ({ rows, limit: null });

/** Expects the newest `count + 1` records, newest first; shows them oldest first. */
function newest<T>(
  records: T[],
  toRows: (record: T) => Cell[][],
  of: string,
  count = MAX_RECORDS,
): SectionData {
  return {
    rows: records.slice(0, count).reverse().flatMap(toRows),
    limit: records.length > count ? { count, of } : null,
  };
}

const within = ({ start, end }: ReportPeriod) => ({ gte: start, lt: end });
/** `@db.Date` values are UTC midnight of the stored day. */
const withinDays = ({ firstDay, lastDay }: ReportPeriod) => ({
  gte: new Date(`${firstDay}T00:00:00.000Z`),
  lte: new Date(`${lastDay}T00:00:00.000Z`),
});
const NEWEST_ID = { id: "desc" as const };
const dayOf = (date: Date) => ({ day: date.toISOString().slice(0, 10) });
const amount = (value: { toFixed(): string } | null) => value && Number(value.toFixed());
const round = (value: number | null) => value && Math.round(value * 10_000) / 10_000;

/** Days of the period that have begun. */
function begunDays({ firstDay, lastDay }: ReportPeriod, now: Date): string[] {
  const days: string[] = [];
  const today = istanbulDay(now);
  for (let day = firstDay; day <= lastDay && day <= today; day = addDays(day, 1)) days.push(day);
  return days;
}

const COVERAGE_GROUPS: Record<CoverageGroup, string> = {
  weigh_in: "Tartım",
  shared: "Ortak sensör",
  electrode: "Elektrot gerilimi",
};
const COVERAGE_STATES: Record<CoverageState, string> = {
  done: "Var",
  pending: "Bekleniyor",
  missing: "Eksik",
  not_applicable: "Kayıt yok (deney tarihleri dışında ya da tarih ayarlanmadı)",
};

const METRICS = [
  ["Toprak sıcaklığı (ortak sensör)", "°C"],
  ["Toprak nemi (ortak sensör)", "%"],
  ["Hava sıcaklığı", "°C"],
  ["Hava nemi", "%"],
] as const;

type SampleDay = { day: string; n: number; first: string; last: string };
type MetricRow = {
  position: number;
  n: number;
  zeros: number;
  mean: number | null;
  low: number | null;
  high: number | null;
  sd: number | null;
};

const TRIAL_KINDS: Record<CalibrationTrial["kind"], string> = {
  SOIL_MOISTURE: "Toprak nemi",
  SOIL_WATER_HOLDING: "Toprağın su tutması",
  FILTER_CONTROL: "Filtre kontrolü",
  ADS1115_MULTIMETER: "ADS1115 ve multimetre",
};
const JOURNAL_KINDS = { OBSERVATION: "Gözlem", PROBLEM: "Sorun", INTERVENTION: "Müdahale" };

const trialQuery = (period: ReportPeriod) => ({
  where: { measuredAt: within(period) },
  orderBy: [{ measuredAt: "desc" as const }, NEWEST_ID],
  take: MAX_RECORDS + 1,
});

/** The values typed in by hand, as label, value and unit. */
function typedValues(row: CalibrationTrial): [string, number | null, string | null][] {
  switch (row.kind) {
    case "SOIL_MOISTURE":
      return [
        ["Kuru ham değer", row.dryAdcCount, null],
        ["Islak ham değer", row.wetAdcCount, null],
      ];
    case "SOIL_WATER_HOLDING":
      return [["Süzülmüş ıslak toprak", amount(row.drainedWetSoilG), "g"]];
    case "FILTER_CONTROL":
      return [
        [`${row.filterMetric}, önce`, amount(row.filterBefore), row.filterUnit],
        [`${row.filterMetric}, sonra`, amount(row.filterAfter), row.filterUnit],
      ];
    case "ADS1115_MULTIMETER":
      return [
        [`Kanal ${row.adsChannel}, ADS1115`, amount(row.adsMv), "mV"],
        [`Kanal ${row.adsChannel}, multimetre`, amount(row.multimeterMv), "mV"],
      ];
  }
}

const SECTIONS: Section[] = [
  {
    key: "kapsam",
    title: "Günlük ölçüm durumu",
    source: "Hesaplanan",
    note: "Her gün her saksı için bir tartım ve her değer için en az bir otomatik ölçüm beklenir. 0 mV ölçüm sayılmaz.",
    columns: ["Gün", "Tür", "Ölçüm", "Durum"],
    load: async ({ prisma, period, now }) => {
      const settings = await getExperimentSettings(prisma);
      const rows: Cell[][] = [];
      for (const day of begunDays(period, now)) {
        const { items } = await getDailyCoverage(day, settings, now, prisma);
        for (const { group, label, state } of items) {
          rows.push([{ day }, COVERAGE_GROUPS[group], label, COVERAGE_STATES[state]]);
        }
      }
      return all(rows);
    },
  },
  {
    key: "otomatik-olcumler",
    title: "Otomatik ölçüm sayıları",
    source: "Cihaz",
    columns: ["Gün", "Ölçüm sayısı", "İlk ölçüm", "Son ölçüm"],
    load: async ({ prisma, period, now }) => {
      const found = await withTimeout(prisma, (tx) => tx.$queryRaw<SampleDay[]>`
        SELECT
          to_char("recordedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS day,
          COUNT(*)::int AS n,
          to_char(MIN("recordedAt"), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS first,
          to_char(MAX("recordedAt"), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last
        FROM readings
        WHERE "deviceId" = ${deviceId()}
          AND "recordedAt" >= (${period.start}::timestamptz AT TIME ZONE 'UTC')
          AND "recordedAt" < (${period.end}::timestamptz AT TIME ZONE 'UTC')
        GROUP BY 1
      `);
      const byDay = new Map(found.map((row) => [row.day, row]));
      return all(
        begunDays(period, now).map((day) => {
          const row = byDay.get(day);
          return row
            ? [{ day }, row.n, { time: new Date(row.first) }, { time: new Date(row.last) }]
            : [{ day }, 0, null, null];
        }),
      );
    },
  },
  {
    key: "sensor-ozeti",
    title: "Sensör ve kanal özeti",
    source: "Hesaplanan",
    note: "Cihaz ölçümlerinden hesaplanır. Toprak nemi ve sıcaklığı tek ortak sensörden gelir, saksıya özel değildir. 0 mV “okunamadı” sayılır: ayrı sütundadır, hesaplara katılmaz.",
    columns: [
      "Ölçüm",
      "Birim",
      "Ölçüm sayısı",
      "0 mV sayısı",
      "Ortalama",
      "En düşük",
      "En yüksek",
      "Standart sapma",
    ],
    load: async ({ prisma, period, sample }) => {
      const found = await withTimeout(prisma, (tx) => tx.$queryRaw<MetricRow[]>`
        SELECT
          position,
          COUNT(value)::int AS n,
          (COUNT(*) FILTER (WHERE unread))::int AS zeros,
          AVG(value)::float8 AS mean,
          MIN(value)::float8 AS low,
          MAX(value)::float8 AS high,
          STDDEV_SAMP(value)::float8 AS sd
        FROM readings
        CROSS JOIN LATERAL (VALUES
          (0, "soilTempC", FALSE),
          (1, "soilMoisture", FALSE),
          (2, "airTempC", FALSE),
          (3, "airHumidity", FALSE),
          (4, NULLIF("electrodeMv"[1], 0), "electrodeMv"[1] = 0),
          (5, NULLIF("electrodeMv"[2], 0), "electrodeMv"[2] = 0),
          (6, NULLIF("electrodeMv"[3], 0), "electrodeMv"[3] = 0),
          (7, NULLIF("electrodeMv"[4], 0), "electrodeMv"[4] = 0),
          (8, NULLIF("electrodeMv"[5], 0), "electrodeMv"[5] = 0),
          (9, NULLIF("electrodeMv"[6], 0), "electrodeMv"[6] = 0)
        ) AS metric(position, value, unread)
        WHERE "deviceId" = ${deviceId()}
          AND "recordedAt" >= (${period.start}::timestamptz AT TIME ZONE 'UTC')
          AND "recordedAt" < (${period.end}::timestamptz AT TIME ZONE 'UTC')
        GROUP BY position
      `);
      const labels = [
        ...METRICS,
        ...[1, 2, 3, 4, 5, 6].map((id) => [`Elektrot gerilimi, ${sample(id)}`, "mV"] as const),
      ];
      return all(
        labels.map(([label, unit], position) => {
          const row = found.find((item) => item.position === position);
          // Zero is a real temperature or moisture, so only voltages have a zero count.
          const zeros = position < METRICS.length ? null : (row?.zeros ?? 0);
          if (!row) return [label, unit, 0, zeros, null, null, null, null];
          return [label, unit, row.n, zeros, ...[row.mean, row.low, row.high, row.sd].map(round)];
        }),
      );
    },
  },
  {
    key: "tartimlar",
    title: "Tartımlar",
    source: "Manuel",
    columns: ["Zaman", "Saksı", "Ağırlık (g)", "Tartan", "Not"],
    load: async ({ prisma, period, sample }) => {
      const found = await withTimeout(prisma, (tx) =>
        tx.weightEntry.findMany({
          where: { measuredAt: within(period) },
          orderBy: [{ measuredAt: "desc" }, { createdAt: "desc" }, NEWEST_ID],
          take: MAX_RECORDS + 1,
        }),
      );
      return newest(
        found,
        (row) => [
          [{ time: row.measuredAt }, sample(row.potId), amount(row.grams), row.measuredBy, row.note],
        ],
        "tartım",
      );
    },
  },
  {
    key: "sulamalar",
    title: "Sulamalar",
    source: "Manuel",
    columns: [
      "Zaman",
      "Saksı",
      "Verilen su (mL)",
      "Pompa süresi (sn)",
      "Önceki ağırlık (g)",
      "Sonraki ağırlık (g)",
      "Önceki nem (%)",
      "Sonraki nem (%)",
      "Sulayan",
      "Not",
    ],
    load: async ({ prisma, period, sample }) => {
      const found = await withTimeout(prisma, (tx) =>
        tx.watering.findMany({
          where: { wateredAt: within(period) },
          orderBy: [{ wateredAt: "desc" }, NEWEST_ID],
          take: MAX_RECORDS + 1,
        }),
      );
      return newest(
        found,
        (row) => [
          [
            { time: row.wateredAt },
            sample(row.potId),
            amount(row.actualMl),
            amount(row.pumpSeconds),
            amount(row.beforeWeightG),
            amount(row.afterWeightG),
            amount(row.beforeMoisturePct),
            amount(row.afterMoisturePct),
            row.wateredBy,
            row.note,
          ],
        ],
        "sulama",
      );
    },
  },
  {
    key: "sulama-toplamlari",
    title: "Sulama toplamları",
    source: "Hesaplanan",
    columns: ["Saksı", "Sulama sayısı", "Toplam su (mL)"],
    load: async ({ prisma, period, sample }) => {
      const found = await withTimeout(prisma, (tx) =>
        tx.watering.groupBy({
          by: ["potId"],
          where: { wateredAt: within(period) },
          _count: true,
          _sum: { actualMl: true },
          orderBy: { potId: "asc" },
        }),
      );
      return all(
        found.map((row) => [sample(row.potId), row._count, amount(row._sum.actualMl)]),
      );
    },
  },
  {
    key: "laboratuvar",
    title: "Laboratuvar sonuçları",
    source: "Manuel",
    note: "Analiz tarihine göre.",
    columns: ["Analiz tarihi", "Numune", "Laboratuvar", "Parametre", "Değer", "Birim", "Yöntem"],
    load: async ({ prisma, period, sample }) => {
      const found = await withTimeout(prisma, (tx) =>
        tx.labResult.findMany({
          where: { analysisDate: withinDays(period) },
          orderBy: [{ analysisDate: "desc" }, NEWEST_ID],
          take: MAX_LONG_RECORDS + 1,
          include: { parameters: { orderBy: { key: "asc" } } },
        }),
      );
      return newest(
        found,
        (row) => {
          const start: Cell[] = [dayOf(row.analysisDate), sample(row.potId), row.laboratoryName];
          // Allowed only together with a PDF report.
          if (row.parameters.length === 0) return [[...start, "Yalnızca PDF raporu", null, null, null]];
          return row.parameters.map((item) => [
            ...start,
            labParameterLabel(item),
            amount(item.numericValue) ?? item.textValue,
            item.unit,
            item.method,
          ]);
        },
        "laboratuvar sonucu",
        MAX_LONG_RECORDS,
      );
    },
  },
  {
    key: "pompa-denemeleri",
    title: "Pompa denemeleri",
    source: "Manuel",
    columns: ["Zaman", "Süre (sn)", "Su (mL)", "Ölçen", "Not"],
    load: async ({ prisma, period }) => {
      const found = await withTimeout(prisma, (tx) =>
        tx.pumpCalibration.findMany(trialQuery(period)),
      );
      return newest(
        found,
        (row) => [
          [
            { time: row.measuredAt },
            amount(row.seconds),
            amount(row.milliliters),
            row.measuredBy,
            row.note,
          ],
        ],
        "deneme",
      );
    },
  },
  {
    key: "kalibrasyonlar",
    title: "Kalibrasyon denemeleri",
    source: "Manuel",
    columns: ["Zaman", "Tür", "Seri", "Değer adı", "Değer", "Birim", "Ölçen", "Not"],
    load: async ({ prisma, period }) => {
      const found = await withTimeout(prisma, (tx) =>
        tx.calibrationTrial.findMany(trialQuery(period)),
      );
      return newest(
        found,
        (row) =>
          typedValues(row).map((values) => [
            { time: row.measuredAt },
            TRIAL_KINDS[row.kind],
            row.seriesLabel,
            ...values,
            row.measuredBy,
            row.note,
          ]),
        "deneme",
      );
    },
  },
  {
    key: "kalibrasyon-sonuclari",
    title: "Kalibrasyon sonuçları",
    source: "Hesaplanan",
    note: "Yalnızca bu dönemdeki denemelerden hesaplanır. Tek denemede standart sapma yoktur.",
    columns: ["Tür", "Seri", "Sonuç", "Birim", "Deneme sayısı", "Ortalama", "Standart sapma"],
    load: async ({ prisma, period }) => {
      const query = trialQuery(period);
      const { pump, trials } = await withTimeout(prisma, async (tx) => ({
        pump: await tx.pumpCalibration.findMany(query),
        trials: await tx.calibrationTrial.findMany(query),
      }));
      const flows = pump
        .slice(0, MAX_RECORDS)
        .map((row) =>
          trialFlow({ seconds: row.seconds.toFixed(), milliliters: row.milliliters.toFixed() }),
        )
        .filter((flow) => flow !== null);
      const rows: Cell[][] = [];
      if (flows.length > 0) {
        const { n, mean, sd } = summary(flows);
        rows.push(["Pompa", null, "Debi", "mL/sn", n, round(mean), round(sd)]);
      }
      for (const group of calibrationGroups(trials.slice(0, MAX_RECORDS).map(toTrialDto))) {
        const about = [
          group.filter?.metric,
          group.adsChannel === null ? null : `Kanal ${group.adsChannel}`,
        ].find(Boolean);
        for (const { label, unit, summary: result } of group.results) {
          rows.push([
            TRIAL_KINDS[group.kind],
            group.seriesLabel,
            about ? `${about}, ${label}` : label,
            unit,
            result.n,
            Number(result.mean.toFixed(6)),
            result.sd === null ? null : Number(result.sd.toFixed(6)),
          ]);
        }
      }
      const cut = pump.length > MAX_RECORDS || trials.length > MAX_RECORDS;
      return { rows, limit: cut ? { count: MAX_RECORDS, of: "deneme" } : null };
    },
  },
  {
    key: "elektrotlar",
    title: "Elektrot olayları",
    source: "Manuel",
    columns: [
      "Gün",
      "Olay",
      "Saksı",
      "Konum",
      "Malzeme",
      "Başlangıç kütlesi (g)",
      "Son kütle (g)",
      "Oksitlenme notu",
    ],
    load: async ({ prisma, period, sample }) => {
      const found = await listElectrodeChanges(prisma, period);
      const events = found.flatMap(({ electrode, fitted, replaced }) => {
        const row = (day: string, event: string): { day: string; cells: Cell[] } => ({
          day,
          cells: [
            { day },
            event,
            sample(electrode.potId),
            electrode.position,
            electrode.material,
            Number(electrode.startMassG),
            electrode.endMassG === null ? null : Number(electrode.endMassG),
            electrode.oxidationNote,
          ],
        });
        return [
          ...(fitted ? [row(electrode.fittedOn, "Takıldı")] : []),
          ...(replaced && electrode.replacedOn ? [row(electrode.replacedOn, "Değiştirildi")] : []),
        ];
      });
      events.sort((a, b) => b.day.localeCompare(a.day));
      return newest(events, ({ cells }) => [cells], "olay");
    },
  },
  {
    key: "elektrot-kutle-kaybi",
    title: "Elektrot kütle kaybı",
    source: "Hesaplanan",
    note: "Bu dönemde değiştirilen elektrotlar. Eksi değer, elektrodun ağırlaştığını gösterir.",
    columns: ["Değiştirilme", "Saksı", "Konum", "Malzeme", "Kütle kaybı (g)", "Kütle kaybı (%)"],
    load: async ({ prisma, period, sample }) => {
      const found = await listElectrodeChanges(prisma, period);
      return newest(
        found.filter(({ electrode, replaced }) => replaced && electrode.endMassG !== null),
        ({ electrode }) => {
          const loss = massLoss(electrode);
          if (!loss || !electrode.replacedOn) return [];
          return [
            [
              { day: electrode.replacedOn },
              sample(electrode.potId),
              electrode.position,
              electrode.material,
              loss.grams,
              round(loss.percent),
            ],
          ];
        },
        "elektrot",
      );
    },
  },
  {
    key: "gunluk",
    title: "Deney günlüğü",
    source: "Manuel",
    columns: ["Zaman", "Tür", "Kaydeden", "Metin", "Fotoğraf sayısı"],
    load: async ({ prisma, period }) => {
      const found = await withTimeout(prisma, (tx) =>
        tx.journalEntry.findMany({
          where: { occurredAt: within(period) },
          orderBy: [{ occurredAt: "desc" }, NEWEST_ID],
          take: MAX_LONG_RECORDS + 1,
          include: { _count: { select: { assets: true } } },
        }),
      );
      return newest(
        found,
        (row) => [
          [
            { time: row.occurredAt },
            JOURNAL_KINDS[row.kind],
            row.recordedBy,
            row.body,
            row._count.assets,
          ],
        ],
        "kayıt",
        MAX_LONG_RECORDS,
      );
    },
  },
  {
    key: "gorevler",
    title: "Günlük görevleri",
    source: "Manuel",
    columns: ["Gün", "Görev", "Ekleyen", "Tamamlanma", "Tamamlayan"],
    load: async ({ prisma, period }) => {
      const found = await withTimeout(prisma, (tx) =>
        tx.journalTask.findMany({
          where: { day: withinDays(period) },
          orderBy: [{ day: "desc" }, { createdAt: "desc" }, NEWEST_ID],
          take: MAX_RECORDS + 1,
        }),
      );
      return newest(
        found,
        (row) => [
          [
            dayOf(row.day),
            row.title,
            row.addedBy,
            row.completedAt && { time: row.completedAt },
            row.completedBy,
          ],
        ],
        "görev",
      );
    },
  },
  {
    key: "duzeltmeler",
    title: "Düzeltmeler",
    source: "Manuel",
    note: "Bu dönemde yapılan düzenleme ve silmeler. Düzeltilen kayıt daha eski olabilir.",
    columns: ["Zaman", "Kayıt", "İşlem", "Alan", "Önce", "Sonra"],
    load: async ({ prisma, period }) => {
      const found = await withTimeout(prisma, (tx) =>
        tx.experimentCorrection.findMany({
          where: { changedAt: within(period) },
          orderBy: [{ changedAt: "desc" }, NEWEST_ID],
          take: MAX_LONG_RECORDS + 1,
        }),
      );
      return newest(
        found,
        (row) => {
          const { title, action, changes } = toCorrectionDto(row);
          const start: Cell[] = [
            { time: row.changedAt },
            title,
            action === "DELETE" ? "Silindi" : "Düzenlendi",
          ];
          if (changes.length === 0) return [[...start, null, null, null]];
          // Typed text is never shown, only that it changed.
          return changes.map(({ label, before, after }) => [
            ...start,
            label,
            before,
            before === null && action !== "DELETE" ? "Değiştirildi" : after,
          ]);
        },
        "düzeltme",
        MAX_LONG_RECORDS,
      );
    },
  },
];

function summary(values: number[]) {
  const n = values.length;
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  const squares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  return { n, mean, sd: n < 2 ? null : Math.sqrt(squares / (n - 1)) };
}

export const isSectionKey = (key: string) => SECTIONS.some((section) => section.key === key);

/**
 * Reads the report from the current records, one query at a time: the pool is
 * small and shared with ingest. A section that fails has null data. Throws when
 * not even the pots can be read. `only` limits it to one section.
 */
export async function loadReport(
  prisma: PrismaClient,
  period: ReportPeriod,
  now: Date,
  only?: string,
): Promise<Report> {
  const pots = await withTimeout(prisma, (tx) =>
    tx.pot.findMany({ select: { id: true, number: true, name: true }, orderBy: { id: "asc" } }),
  );
  const labels = sampleLabels(pots);
  const context = { prisma, period, now, sample: (id: number | null) => labels[sampleOf(id)] };

  const report: Report = { period, createdAt: now, sections: [] };
  for (const { load, ...info } of SECTIONS) {
    if (only && info.key !== only) continue;
    const data = await load(context).catch((error: unknown) => {
      console.error(`[reports] ${info.key} failed`, { code: safeErrorCode(error) });
      return null;
    });
    report.sections.push({ ...info, data });
  }
  return report;
}

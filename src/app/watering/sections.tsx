import Link from "next/link";
import type { ReactNode } from "react";
import { formatAmount, formatWeighTime } from "@/app/pots/[id]/forms";
import { Card, Pill, Stat } from "@/components/ui";
import { cn } from "@/lib/cn";
import type { PotSummary } from "@/lib/experiment/pots";
import type { PumpEstimate } from "@/lib/settings/pump-estimate";
import type { CalibrationPage } from "@/lib/watering/calibrations";
import type { WateringDto } from "@/lib/watering/contracts";
import {
  FLOW_TRIAL_COUNT,
  MIN_RELIABLE_TRIALS,
  pumpSecondsFor,
  trialFlow,
  waterNeed,
  type FlowStats,
} from "@/lib/watering/flow";
import type { DailyWaterPage, PotWateringTotal, WateringPage } from "@/lib/watering/waterings";
import { AddCalibrationButton, CalibrationActions } from "./calibration-editor";
import {
  CALIBRATIONS_HEADING_ID,
  WATERINGS_HEADING_ID,
  formatCalendarDay,
  formatDuration,
  formatFlow,
  wateringHref,
  weightCheckText,
  type PotOption,
  type WateringQuery,
} from "./forms";
import { AddWateringButton, WateringActions } from "./watering-editor";

const NO_DATA = "Veri yok";
/** A failed read is an error and must never look like missing data. */
const NOT_LOADED = "Yüklenemedi";

export type Loaded<T> = { ok: true; data: T } | { ok: false };

const bodyClass = "px-4 py-4 text-sm sm:px-5";
const linkClass =
  "inline-flex h-10 items-center rounded-lg border border-line bg-surface px-3.5 font-medium text-ink transition-colors hover:border-line-hover";

function SectionHeader({
  title,
  id,
  children,
}: {
  title: string;
  id?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
      <h2 id={id} tabIndex={id ? -1 : undefined} className="text-sm font-semibold text-ink">
        {title}
      </h2>
      {children}
    </div>
  );
}

function LoadError({ message }: { message: string }) {
  return (
    <p role="alert" className={cn(bodyClass, "text-danger")}>
      {message} Sayfayı yenileyip tekrar deneyin.
    </p>
  );
}

function Pages({
  label,
  page,
  pageCount,
  href,
}: {
  label: string;
  page: number;
  pageCount: number;
  href: (page: number) => string;
}) {
  if (pageCount <= 1) return null;
  return (
    <nav
      aria-label={label}
      className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm sm:px-5"
    >
      <p className="text-muted">
        Sayfa {page} / {pageCount}
      </p>
      <div className="flex gap-2">
        {page > 1 ? (
          <Link href={href(page - 1)} scroll={false} className={linkClass}>
            Daha yeni
          </Link>
        ) : null}
        {page < pageCount ? (
          <Link href={href(page + 1)} scroll={false} className={linkClass}>
            Daha eski
          </Link>
        ) : null}
      </div>
    </nav>
  );
}

function Details({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="mt-2 space-y-1.5 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-3">
          <dt className="text-muted">{label}</dt>
          <dd className="tabular min-w-0 text-right font-medium text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const NEED_PILL = {
  needed: { tone: "warn", label: "Sulama gerekli" },
  enough: { tone: "ok", label: "Sulama gerekmiyor" },
  unknown: { tone: "neutral", label: NO_DATA },
} as const;

function pumpTime(deficitMl: number | null, estimate: Loaded<PumpEstimate | null>): string {
  if (deficitMl === null) return NO_DATA;
  if (deficitMl === 0) return "Gerekmiyor";
  if (!estimate.ok) return NOT_LOADED;
  if (estimate.data === null) return "Debi denemesi yok";
  const { source, mlPerSecond, rough } = estimate.data;
  const seconds = pumpSecondsFor(deficitMl, mlPerSecond);
  if (seconds === null) return NO_DATA;
  const label = source === "manual" ? " (elle girilen debi)" : rough ? " (kaba tahmin)" : "";
  return `≈ ${formatDuration(seconds)}${label}`;
}

function PotRow({
  pot,
  label,
  estimate,
  totals,
}: {
  pot: PotSummary;
  label: string;
  estimate: Loaded<PumpEstimate | null>;
  totals: Loaded<PotWateringTotal[]>;
}) {
  const need = NEED_PILL[waterNeed(pot.waterDeficitMl)];
  const total = totals.ok ? totals.data.find((row) => row.potId === pot.id) : undefined;
  const grams = (value: string | null) => (value === null ? NO_DATA : `${formatAmount(value)} g`);

  let last = NOT_LOADED;
  if (totals.ok) {
    last =
      total?.lastWateredAt && total.lastMl
        ? `${formatAmount(total.lastMl)} mL, ${formatWeighTime(total.lastWateredAt)}`
        : NO_DATA;
  }

  return (
    <li className="min-w-0 rounded-lg border border-line px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 text-sm font-semibold text-ink [overflow-wrap:anywhere]">
          <Link href={`/pots/${pot.id}`} className="underline-offset-2 hover:underline">
            {label}
          </Link>
        </h3>
        <Pill tone={need.tone}>{need.label}</Pill>
      </div>
      <Details
        rows={[
          ["Güncel ağırlık", grams(pot.currentWeightG)],
          ["Hedef ağırlık", grams(pot.targetWeightG)],
          [
            "Eksik su",
            pot.waterDeficitMl === null ? NO_DATA : `${formatAmount(pot.waterDeficitMl)} mL`,
          ],
          ["Tahmini pompa süresi", pumpTime(pot.waterDeficitMl, estimate)],
          ["Son sulama", last],
        ]}
      />
      {pot.lastWeighedAt ? (
        <p className="mt-2 text-xs text-muted">Son tartım: {formatWeighTime(pot.lastWeighedAt)}</p>
      ) : null}
    </li>
  );
}

export function NeedSection({
  pots,
  labels,
  estimate,
  totals,
}: {
  pots: Loaded<PotSummary[]>;
  labels: Map<number, string>;
  estimate: Loaded<PumpEstimate | null>;
  totals: Loaded<PotWateringTotal[]>;
}) {
  return (
    <Card>
      <SectionHeader title="Su ihtiyacı" />
      {pots.ok ? (
        <div className="space-y-3 px-4 py-4 sm:px-5">
          <p className="text-sm text-muted">
            Eksik su, hedef ağırlıktan son tartımın çıkarılmasıyla bulunur (1 g = 1 mL). Eksik 0
            mL’den büyükse “Sulama gerekli” yazar. Süre, eksik suyun{" "}
            {estimate.ok && estimate.data?.source === "manual"
              ? "ayarlarda elle girilen debiye"
              : `son ${FLOW_TRIAL_COUNT} denemenin ortalama debisine`}{" "}
            bölünmesidir.
          </p>
          {estimate.ok ? null : (
            <p role="alert" className="text-sm text-danger">
              Tahmini pompa süresi yüklenemedi. Sayfayı yenileyip tekrar deneyin.
            </p>
          )}
          <p className="text-sm text-ink">
            Pompa bu sayfadan çalıştırılamaz, yalnızca cihazdaki düğmeyle çalışır.
          </p>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {pots.data.map((pot) => (
              <PotRow
                key={pot.id}
                pot={pot}
                label={labels.get(pot.id) ?? `Kanal ${pot.id}`}
                estimate={estimate}
                totals={totals}
              />
            ))}
          </ul>
        </div>
      ) : (
        <LoadError message="Saksı ağırlıkları yüklenemedi." />
      )}
    </Card>
  );
}

function PotFilter({ options, query }: { options: PotOption[]; query: WateringQuery }) {
  const items = [{ id: null, label: "Tümü" }, ...options];
  return (
    <nav aria-label="Saksı filtresi" className="border-b border-line px-4 py-3 sm:px-5">
      <ul className="flex flex-wrap gap-2">
        {items.map(({ id, label }) => (
          <li key={id ?? "all"} className="min-w-0">
            <Link
              href={wateringHref({ ...query, pot: id, page: 1 })}
              scroll={false}
              aria-current={id === query.pot ? "true" : undefined}
              className={cn(
                "inline-flex min-h-9 max-w-full items-center rounded-lg border px-3 py-1 text-xs font-medium transition-colors [overflow-wrap:anywhere]",
                id === query.pot
                  ? "border-ink bg-subtle text-ink"
                  : "border-line text-muted hover:border-line-hover hover:text-ink",
              )}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function wateringFacts(entry: WateringDto): string[] {
  const pair = (
    label: string,
    before: string | null,
    after: string | null,
    withUnit: (amount: string) => string,
  ) => {
    if (before === null && after === null) return null;
    const show = (value: string | null) =>
      value === null ? NO_DATA : withUnit(formatAmount(value));
    return `${label}: önce ${show(before)}, sonra ${show(after)}`;
  };
  return [
    entry.pumpSeconds === null ? null : `Pompa süresi: ${formatAmount(entry.pumpSeconds)} sn`,
    pair("Ağırlık", entry.beforeWeightG, entry.afterWeightG, (amount) => `${amount} g`),
    weightCheckText(entry.beforeWeightG, entry.afterWeightG, entry.actualMl),
    pair(
      "Elle ölçülen nem",
      entry.beforeMoisturePct,
      entry.afterMoisturePct,
      (amount) => `%${amount}`,
    ),
  ].filter((fact) => fact !== null);
}

/** Also usable on a pot page; pass that section's heading id for the focus. */
export function WateringList({
  entries,
  pots,
  csrfToken,
  headingId,
}: {
  entries: WateringDto[];
  pots: PotOption[];
  csrfToken: string | null;
  headingId?: string;
}) {
  if (entries.length === 0) {
    return <p className={cn(bodyClass, "text-muted")}>Henüz sulama kaydı yok.</p>;
  }
  return (
    <ul className="divide-y divide-line">
      {entries.map((entry) => {
        const label = pots.find((pot) => pot.id === entry.potId)?.label ?? `Kanal ${entry.potId}`;
        const amount = `${formatAmount(entry.actualMl)} mL`;
        const time = formatWeighTime(entry.wateredAt);
        return (
          <li
            key={entry.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
          >
            <div className="min-w-0 max-w-full text-sm [overflow-wrap:anywhere]">
              <p className="text-ink">
                <span className="tabular font-semibold">{amount}</span> · {label}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                <time dateTime={entry.wateredAt}>{time}</time> · {entry.wateredBy}
              </p>
              {wateringFacts(entry).map((fact) => (
                <p key={fact} className="mt-0.5 text-xs text-muted">
                  {fact}
                </p>
              ))}
              {entry.note ? (
                <p className="mt-1 whitespace-pre-line text-ink">{entry.note}</p>
              ) : null}
            </div>
            {csrfToken ? (
              <WateringActions
                entry={entry}
                summary={`${label}, ${amount}, ${time}`}
                pots={pots}
                csrfToken={csrfToken}
                headingId={headingId}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function HistorySection({
  history,
  pots,
  query,
  csrfToken,
}: {
  history: Loaded<WateringPage>;
  pots: PotOption[];
  query: WateringQuery;
  csrfToken: string | null;
}) {
  return (
    <Card>
      <SectionHeader title="Sulama geçmişi" id={WATERINGS_HEADING_ID}>
        {csrfToken ? (
          <AddWateringButton pots={pots} defaultPotId={query.pot} csrfToken={csrfToken} />
        ) : null}
      </SectionHeader>
      <PotFilter options={pots} query={query} />
      {history.ok ? (
        <>
          <WateringList entries={history.data.entries} pots={pots} csrfToken={csrfToken} />
          <Pages
            label="Sulama sayfaları"
            page={history.data.page}
            pageCount={history.data.pageCount}
            href={(page) => wateringHref({ ...query, page })}
          />
        </>
      ) : (
        <LoadError message="Sulama kayıtları yüklenemedi." />
      )}
    </Card>
  );
}

export function TotalsSection({
  totals,
  daily,
  labels,
  query,
}: {
  totals: Loaded<PotWateringTotal[]>;
  daily: Loaded<DailyWaterPage>;
  labels: Map<number, string>;
  query: WateringQuery;
}) {
  const label = (potId: number) => labels.get(potId) ?? `Kanal ${potId}`;
  const amount = (row: { totalMl: string; count: number }) =>
    row.count === 0 ? NO_DATA : `${formatAmount(row.totalMl)} mL (${row.count} sulama)`;

  return (
    <Card>
      <SectionHeader title="Toplam su" />
      {totals.ok ? (
        <div className="px-4 py-4 sm:px-5">
          <h3 className="text-sm font-medium text-ink">Tüm kayıtlar</h3>
          <Details rows={totals.data.map((row) => [label(row.potId), amount(row)])} />
        </div>
      ) : (
        <LoadError message="Toplamlar yüklenemedi." />
      )}
      <div className="border-t border-line">
        {daily.ok ? (
          <>
            <div className="px-4 py-4 sm:px-5">
              <h3 className="text-sm font-medium text-ink">Günlük</h3>
              {daily.data.days.length === 0 ? (
                <p className="mt-2 text-sm text-muted">Henüz sulama kaydı yok.</p>
              ) : (
                <ul className="mt-2 grid gap-x-8 gap-y-4 sm:grid-cols-2">
                  {daily.data.days.map(({ day, pots }) => (
                    <li key={day} className="min-w-0">
                      <h4 className="text-xs font-medium text-muted">
                        <time dateTime={day}>{formatCalendarDay(day)}</time>
                      </h4>
                      <Details rows={pots.map((row) => [label(row.potId), amount(row)])} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <Pages
              label="Günlük toplam sayfaları"
              page={daily.data.page}
              pageCount={daily.data.pageCount}
              href={(dayPage) => wateringHref({ ...query, dayPage })}
            />
          </>
        ) : (
          <LoadError message="Günlük toplamlar yüklenemedi." />
        )}
      </div>
    </Card>
  );
}

export function CalibrationSection({
  flow,
  estimate,
  trials,
  query,
  csrfToken,
}: {
  flow: Loaded<FlowStats | null>;
  estimate: Loaded<PumpEstimate | null>;
  trials: Loaded<CalibrationPage>;
  query: WateringQuery;
  csrfToken: string | null;
}) {
  return (
    <Card>
      <SectionHeader title="Pompa debisi" id={CALIBRATIONS_HEADING_ID}>
        {csrfToken ? <AddCalibrationButton csrfToken={csrfToken} /> : null}
      </SectionHeader>
      {estimate.ok && estimate.data?.source === "manual" ? (
        <p className={cn(bodyClass, "border-b border-line text-ink")}>
          <span className="font-semibold">
            Elle girilen debi: {formatFlow(estimate.data.mlPerSecond)} mL/sn.
          </span>{" "}
          Tahmini süre, denemeler yerine{" "}
          <Link href="/settings" className="underline underline-offset-2">
            ayarlardaki
          </Link>{" "}
          bu değeri kullanır.
        </p>
      ) : null}
      {flow.ok ? (
        <div className="space-y-3 px-4 py-4 sm:px-5">
          <p className="text-sm text-muted">
            Elle debi girilmemişse tahmin, son {FLOW_TRIAL_COUNT} denemenin ortalamasını kullanır.{" "}
            {MIN_RELIABLE_TRIALS} denemeden azsa kaba tahmindir. İkisi de yoksa süre hesaplanmaz.
          </p>
          {flow.data ? (
            <>
              {flow.data.rough ? <Pill tone="warn">Kaba tahmin: {flow.data.n} deneme</Pill> : null}
              <div className="grid gap-3 sm:grid-cols-3">
                <Stat
                  label="Ortalama debi"
                  value={formatFlow(flow.data.mean)}
                  unit="mL/sn"
                  hint={`Son ${flow.data.n} deneme`}
                />
                <Stat
                  label="Örneklem standart sapması"
                  value={flow.data.sd === null ? NO_DATA : formatFlow(flow.data.sd)}
                  unit={flow.data.sd === null ? undefined : "mL/sn"}
                  hint={flow.data.sd === null ? "En az 2 deneme gerekir" : undefined}
                />
                <Stat
                  label="Değişim katsayısı"
                  value={flow.data.cvPct === null ? NO_DATA : `%${formatAmount(flow.data.cvPct)}`}
                  hint={flow.data.cvPct === null ? "En az 2 deneme gerekir" : undefined}
                />
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <LoadError message="Pompa debisi yüklenemedi." />
      )}
      <div className="border-t border-line">
        {!trials.ok ? (
          <LoadError message="Denemeler yüklenemedi." />
        ) : trials.data.entries.length === 0 ? (
          <p className={cn(bodyClass, "text-muted")}>Henüz debi denemesi yok.</p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {trials.data.entries.map((entry) => {
                const rate = trialFlow(entry);
                const amounts = `${formatAmount(entry.seconds)} sn, ${formatAmount(entry.milliliters)} mL`;
                const time = formatWeighTime(entry.measuredAt);
                return (
                  <li
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
                  >
                    <div className="min-w-0 max-w-full text-sm [overflow-wrap:anywhere]">
                      <p className="tabular text-ink">
                        <span className="font-semibold">
                          {rate === null ? NO_DATA : `${formatFlow(rate)} mL/sn`}
                        </span>{" "}
                        · {amounts}
                      </p>
                      <p className="mt-0.5 text-xs text-muted">
                        <time dateTime={entry.measuredAt}>{time}</time> · {entry.measuredBy}
                      </p>
                      {entry.note ? (
                        <p className="mt-1 whitespace-pre-line text-ink">{entry.note}</p>
                      ) : null}
                    </div>
                    {csrfToken ? (
                      <CalibrationActions
                        entry={entry}
                        summary={`${amounts}, ${time}`}
                        csrfToken={csrfToken}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <Pages
              label="Deneme sayfaları"
              page={trials.data.page}
              pageCount={trials.data.pageCount}
              href={(trialPage) => wateringHref({ ...query, trialPage })}
            />
          </>
        )}
      </div>
    </Card>
  );
}

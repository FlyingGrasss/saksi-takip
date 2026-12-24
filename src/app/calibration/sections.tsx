import Link from "next/link";
import type { ReactNode } from "react";
import { formatAmount, formatWeighTime } from "@/app/pots/[id]/forms";
import { AddCalibrationButton, CalibrationActions } from "@/app/watering/calibration-editor";
import { CALIBRATIONS_HEADING_ID, formatFlow } from "@/app/watering/forms";
import type { Loaded } from "@/app/watering/sections";
import { Card } from "@/components/ui";
import type { CalibrationKind } from "@/lib/calibration/contracts";
import type { CalibrationGroup } from "@/lib/calibration/stats";
import type { CalibrationStats, CalibrationTrialPage } from "@/lib/calibration/trials";
import type { CalibrationPage } from "@/lib/watering/calibrations";
import { FLOW_TRIAL_COUNT, trialFlow } from "@/lib/watering/flow";
import {
  KIND_INFO,
  PUMP_PARAM,
  calibrationHref,
  formatQuantity,
  groupTitle,
  trialOptions,
  trialSource,
  trialSummary,
  type HistoryPages,
} from "./forms";
import { LoadError } from "./load-error";
import { AddTrialButton, TrialActions } from "./trial-editor";

const bodyClass = "px-4 py-4 text-sm sm:px-5";
const linkClass =
  "inline-flex h-10 items-center rounded-lg border border-line bg-surface px-3.5 font-medium text-ink transition-colors hover:border-line-hover";
const STATS_ERROR = "Ortalamalar yüklenemedi.";
const HISTORY_ERROR = "Denemeler yüklenemedi.";

type SectionProps = {
  stats: Loaded<CalibrationStats>;
  pages: HistoryPages;
  csrfToken: string | null;
};

function Section({
  title,
  headingId,
  intro,
  action,
  children,
}: {
  title: string;
  headingId: string;
  intro: string;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <h2 id={headingId} tabIndex={-1} className="scroll-mt-20 text-sm font-semibold text-ink">
          {title}
        </h2>
        {action}
      </div>
      <p className="px-4 pt-4 text-sm text-muted sm:px-5">{intro}</p>
      {children}
    </Card>
  );
}

type ResultRow = { label: string; mean: string; sd: string | null };

/** Mean and deviation of one set of comparable trials. */
function Results({
  title,
  n,
  rows,
  children,
}: {
  title: string;
  n: number;
  rows: ResultRow[];
  children?: ReactNode;
}) {
  return (
    <li className="min-w-0 rounded-lg border border-line px-4 py-3 text-sm [overflow-wrap:anywhere]">
      <h3 className="font-semibold text-ink">{title}</h3>
      <p className="mt-0.5 text-xs text-muted">
        {n} denemenin ortalaması{n === 1 ? ". Sapma için en az 2 deneme gerekir." : ""}
      </p>
      <dl className="mt-2 space-y-2">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-3">
            <dt className="text-muted">{row.label}</dt>
            <dd className="tabular min-w-0 text-right">
              <span className="font-medium text-ink">{row.mean}</span>
              {row.sd === null ? null : (
                <span className="block text-xs text-muted">Standart sapma: {row.sd}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {children}
    </li>
  );
}

function GroupResults({ group }: { group: CalibrationGroup }) {
  return (
    <Results
      title={groupTitle(group)}
      n={group.n}
      rows={group.results.map((result) => ({
        label: result.label,
        mean: formatQuantity(result.summary.mean, result),
        sd:
          result.summary.sd === null
            ? null
            : formatQuantity(result.summary.sd, { ...result, signed: false }),
      }))}
    >
      {group.firmware ? (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-xs text-muted">Firmware’e elle yazılacak öneri:</p>
          <pre className="mt-1 whitespace-pre-wrap font-mono text-xs text-ink">
            {`#define SOIL_DRY_RAW ${group.firmware.dryRaw}\n#define SOIL_WET_RAW ${group.firmware.wetRaw}`}
          </pre>
        </div>
      ) : null}
    </Results>
  );
}

const ResultList = ({ children }: { children: ReactNode }) => (
  <ul className="grid gap-3 px-4 py-4 sm:grid-cols-2 sm:px-5">{children}</ul>
);

/** History rows with the pager; the error and empty states never look alike. */
function History<T extends { id: string; measuredAt: string; measuredBy: string; note: string | null }>({
  title,
  history,
  param,
  pages,
  children,
  actions,
}: {
  title: string;
  history: Loaded<{ entries: T[]; page: number; pageCount: number }>;
  param: string;
  pages: HistoryPages;
  children: (entry: T) => ReactNode;
  actions: (entry: T, time: string) => ReactNode;
}) {
  if (!history.ok) {
    return (
      <div className="border-t border-line">
        <LoadError message={HISTORY_ERROR} />
      </div>
    );
  }
  const { entries, page, pageCount } = history.data;
  return (
    <div className="border-t border-line">
      <h3 className="px-4 pt-4 text-sm font-medium text-ink sm:px-5">Geçmiş</h3>
      {entries.length === 0 ? (
        <p className={`${bodyClass} text-muted`}>Henüz deneme yok.</p>
      ) : (
        <ul className="divide-y divide-line">
          {entries.map((entry) => {
            const time = formatWeighTime(entry.measuredAt);
            return (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
              >
                <div className="min-w-0 max-w-full text-sm [overflow-wrap:anywhere]">
                  {children(entry)}
                  <p className="mt-0.5 text-xs text-muted">
                    <time dateTime={entry.measuredAt}>{time}</time> · {entry.measuredBy}
                  </p>
                  {entry.note ? (
                    <p className="mt-1 whitespace-pre-line text-ink">{entry.note}</p>
                  ) : null}
                </div>
                {actions(entry, time)}
              </li>
            );
          })}
        </ul>
      )}
      {pageCount > 1 ? (
        <nav
          aria-label={`${title} geçmiş sayfaları`}
          className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm sm:px-5"
        >
          <p className="text-muted">
            Sayfa {page} / {pageCount}
          </p>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link href={calibrationHref(pages, param, page - 1)} scroll={false} className={linkClass}>
                Daha yeni
              </Link>
            ) : null}
            {page < pageCount ? (
              <Link href={calibrationHref(pages, param, page + 1)} scroll={false} className={linkClass}>
                Daha eski
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}

/** The same trials, dialogs and estimate as on /watering, plus the mean of all trials. */
export function PumpSection({
  stats,
  pages,
  csrfToken,
  history,
}: SectionProps & { history: Loaded<CalibrationPage> }) {
  const pump = stats.ok ? stats.data.pump : null;
  const flow = (value: number) => `${formatFlow(value)} mL/sn`;
  const row = ({ mean, sd }: { mean: number; sd: number | null }): ResultRow[] => [
    { label: "Debi", mean: flow(mean), sd: sd === null ? null : flow(sd) },
  ];

  return (
    <Section
      title="Pompa debisi"
      headingId={CALIBRATIONS_HEADING_ID}
      intro={`Sulama sayfasındaki denemelerle aynıdır. Oradaki süre tahmini son ${FLOW_TRIAL_COUNT} denemeyi kullanır.`}
      action={csrfToken ? <AddCalibrationButton csrfToken={csrfToken} /> : null}
    >
      {pump === null ? <LoadError message={STATS_ERROR} /> : null}
      {pump?.all ? (
        <ResultList>
          <Results title="Tüm denemeler" n={pump.all.n} rows={row(pump.all)} />
          {pump.estimate ? (
            <Results title="Sulama tahmini" n={pump.estimate.n} rows={row(pump.estimate)} />
          ) : null}
        </ResultList>
      ) : (
        <div className="h-4" />
      )}
      <History
        title="Pompa debisi"
        history={history}
        param={PUMP_PARAM}
        pages={pages}
        actions={(entry, time) =>
          csrfToken ? (
            <CalibrationActions
              entry={entry}
              summary={`${formatAmount(entry.seconds)} sn, ${formatAmount(entry.milliliters)} mL, ${time}`}
              csrfToken={csrfToken}
            />
          ) : null
        }
      >
        {(entry) => {
          const rate = trialFlow(entry);
          return (
            <p className="tabular text-ink">
              {rate === null ? null : <span className="font-semibold">{flow(rate)} · </span>}
              {formatAmount(entry.seconds)} sn, {formatAmount(entry.milliliters)} mL
            </p>
          );
        }}
      </History>
    </Section>
  );
}

export function TrialSection({
  kind,
  stats,
  pages,
  csrfToken,
  history,
}: SectionProps & { kind: CalibrationKind; history: Loaded<CalibrationTrialPage> }) {
  const { title, headingId, param, intro } = KIND_INFO[kind];
  const groups = stats.ok ? stats.data.groups.filter((group) => group.kind === kind) : [];
  const options = trialOptions(groups, kind);

  return (
    <Section
      title={title}
      headingId={headingId}
      intro={intro}
      action={
        csrfToken ? <AddTrialButton kind={kind} options={options} csrfToken={csrfToken} /> : null
      }
    >
      {stats.ok ? null : <LoadError message={STATS_ERROR} />}
      {groups.length > 0 ? (
        <ResultList>
          {groups.map((group) => (
            <GroupResults key={group.key} group={group} />
          ))}
        </ResultList>
      ) : (
        <div className="h-4" />
      )}
      <History
        title={title}
        history={history}
        param={param}
        pages={pages}
        actions={(entry, time) =>
          csrfToken ? (
            <TrialActions
              entry={entry}
              summary={`${trialSummary(entry)}, ${time}`}
              options={options}
              csrfToken={csrfToken}
            />
          ) : null
        }
      >
        {(entry) => {
          const source = trialSource(entry);
          return (
            <>
              <p className="tabular font-semibold text-ink">{trialSummary(entry)}</p>
              <p className="mt-0.5 text-xs text-muted">
                Seri: {entry.seriesLabel}
                {source ? ` · ${source}` : ""}
              </p>
            </>
          );
        }}
      </History>
    </Section>
  );
}

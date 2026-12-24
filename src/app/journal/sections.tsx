import Link from "next/link";
import type { ReactNode } from "react";
import { formatWeighTime } from "@/app/pots/[id]/forms";
import { ExperimentPhotoEditor } from "@/components/experiment-photo-editor";
import { Card, Pill } from "@/components/ui";
import { cn } from "@/lib/cn";
import { JOURNAL_KIND_LABELS } from "@/lib/journal/contracts";
import type {
  CoverageExemption,
  CoverageGroup,
  CoverageState,
  DailyCoverage,
} from "@/lib/journal/coverage";
import type { JournalPeriod } from "@/lib/journal/journal";
import { ENTRIES_HEADING_ID, TASKS_HEADING_ID, missingUsualTasks } from "./forms";
import {
  AddEntryButton,
  AddTaskButton,
  AddUsualTasksButton,
  EntryActions,
  RetryButton,
  TaskActions,
  TaskToggle,
} from "./journal-editor";

/** Null means the read failed, which must never look like an empty day. */
type Loaded<T> = T | null;
type JournalProps = {
  journal: Loaded<JournalPeriod>;
  day: string;
  csrfToken: string | null;
};

const bodyClass = "px-4 py-4 text-sm sm:px-5";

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
    <div className={cn(bodyClass, "flex flex-wrap items-center justify-between gap-3")}>
      <p role="alert" className="text-danger">
        {message}
      </p>
      <RetryButton />
    </div>
  );
}

function MoreNote({ shown }: { shown: number }) {
  return (
    <p className={cn(bodyClass, "border-t border-line text-warn")}>
      Bu günde daha fazla kayıt var. Yalnızca {shown} tanesi gösteriliyor.
    </p>
  );
}

export function TasksSection({ journal, day, csrfToken }: JournalProps) {
  const tasks = journal?.tasks ?? [];
  const usual = journal ? missingUsualTasks(tasks.map((task) => task.title)) : [];
  return (
    <Card>
      <SectionHeader title="Yapılacaklar" id={TASKS_HEADING_ID}>
        {csrfToken ? <AddTaskButton day={day} csrfToken={csrfToken} /> : null}
      </SectionHeader>
      {!journal ? (
        <LoadError message="Yapılacaklar yüklenemedi." />
      ) : tasks.length === 0 ? (
        <p className={cn(bodyClass, "text-muted")}>Bu gün için görev yok.</p>
      ) : (
        <ul className="divide-y divide-line">
          {tasks.map((task) => (
            <li
              key={task.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
            >
              <div className="min-w-0 max-w-full space-y-1 text-sm [overflow-wrap:anywhere]">
                <p className="text-ink">{task.title}</p>
                <p className="text-xs text-muted">Ekleyen: {task.addedBy}</p>
                {task.completedAt ? (
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <Pill tone="ok">Tamamlandı</Pill>
                    <span>
                      {task.completedBy} ·{" "}
                      <time dateTime={task.completedAt}>{formatWeighTime(task.completedAt)}</time>
                    </span>
                  </p>
                ) : (
                  <Pill>Yapılacak</Pill>
                )}
              </div>
              {csrfToken ? (
                <div className="flex flex-wrap gap-2">
                  <TaskToggle task={task} csrfToken={csrfToken} />
                  <TaskActions task={task} csrfToken={csrfToken} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {journal?.moreTasks ? <MoreNote shown={tasks.length} /> : null}
      {csrfToken && usual.length > 0 ? (
        <div className={cn(bodyClass, "border-t border-line")}>
          <AddUsualTasksButton day={day} titles={usual} csrfToken={csrfToken} />
        </div>
      ) : null}
    </Card>
  );
}

const KIND_TONES = { OBSERVATION: "neutral", PROBLEM: "danger", INTERVENTION: "ok" } as const;

export function EntriesSection({ journal, day, csrfToken }: JournalProps) {
  return (
    <Card>
      <SectionHeader title="Gözlem, sorun ve müdahaleler" id={ENTRIES_HEADING_ID}>
        {csrfToken ? <AddEntryButton day={day} csrfToken={csrfToken} /> : null}
      </SectionHeader>
      {!journal ? (
        <LoadError message="Günlük kayıtları yüklenemedi." />
      ) : journal.entries.length === 0 ? (
        <p className={cn(bodyClass, "text-muted")}>Bu gün için kayıt yok.</p>
      ) : (
        <ul className="divide-y divide-line">
          {journal.entries.map((entry) => {
            const time = formatWeighTime(entry.occurredAt);
            const summary = `${JOURNAL_KIND_LABELS[entry.kind]}, ${time}`;
            return (
              <li key={entry.id} className="space-y-3 px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 max-w-full space-y-1">
                    <Pill tone={KIND_TONES[entry.kind]}>{JOURNAL_KIND_LABELS[entry.kind]}</Pill>
                    <p className="text-xs text-muted [overflow-wrap:anywhere]">
                      <time dateTime={entry.occurredAt}>{time}</time> · {entry.recordedBy}
                    </p>
                  </div>
                  {csrfToken ? (
                    <EntryActions entry={entry} summary={summary} day={day} csrfToken={csrfToken} />
                  ) : null}
                </div>
                <p className="whitespace-pre-line text-sm text-ink [overflow-wrap:anywhere]">
                  {entry.body}
                </p>
                <ExperimentPhotoEditor
                  owner={{ kind: "journal", id: entry.id }}
                  version={entry.version}
                  photos={entry.photos}
                  label={summary}
                  csrfToken={csrfToken}
                />
              </li>
            );
          })}
        </ul>
      )}
      {journal?.moreEntries ? <MoreNote shown={journal.entries.length} /> : null}
    </Card>
  );
}

const STATE_PILLS: Record<CoverageState, { tone: "ok" | "neutral" | "warn"; text: string }> = {
  done: { tone: "ok", text: "Tamamlandı" },
  pending: { tone: "neutral", text: "Bekleniyor" },
  missing: { tone: "warn", text: "Eksik" },
  not_applicable: { tone: "neutral", text: "Kayıt yok" },
};

const GROUPS: { group: CoverageGroup; title: string; note: string }[] = [
  { group: "weigh_in", title: "Tartım", note: "Elle, her saksı için en az bir tartım" },
  {
    group: "shared",
    title: "Ortak sensörler",
    note: "Otomatik. Bu değerler tek bir saksıya ait değildir",
  },
  {
    group: "electrode",
    title: "Elektrot gerilimi",
    note: "Otomatik. 0 mV “okunamadı” demektir, ölçüm sayılmaz",
  },
];

const EXEMPTION_TEXT: Record<Exclude<CoverageExemption, "start_not_set">, string> = {
  before_start: "Bu gün deney başlamadan önce. Eksik ölçüm uyarısı verilmez.",
  after_end: "Bu gün deney bittikten sonra. Eksik ölçüm uyarısı verilmez.",
};

function CoverageSummary({ coverage }: { coverage: DailyCoverage }) {
  const { counts, exemption, items } = coverage;
  if (exemption === "start_not_set") {
    return (
      <p className="text-muted">
        Deney başlangıç tarihi ayarlanmadı. Eksik ölçüm uyarısı verilmez.{" "}
        <Link href="/settings" className="font-medium text-ink underline underline-offset-2">
          Ayarlara git
        </Link>
      </p>
    );
  }
  if (exemption) return <p className="text-muted">{EXEMPTION_TEXT[exemption]}</p>;
  return (
    <p className={counts.missing > 0 ? "text-warn" : "text-muted"}>
      {items.length} ölçümden {counts.done} tanesi tamamlandı
      {counts.missing > 0 ? `, ${counts.missing} tanesi eksik` : ""}
      {counts.pending > 0 ? `, ${counts.pending} tanesi bekleniyor` : ""}. Son kayıt zamanı:{" "}
      {formatWeighTime(coverage.dueAt)}.
    </p>
  );
}

export function CoverageSection({ coverage }: { coverage: Loaded<DailyCoverage> }) {
  return (
    <Card>
      <SectionHeader title="Günün ölçümleri" />
      {!coverage ? (
        <LoadError message="Ölçüm durumu yüklenemedi." />
      ) : (
        <div className={cn(bodyClass, "space-y-5")}>
          <CoverageSummary coverage={coverage} />
          {GROUPS.map(({ group, title, note }) => (
            <div key={group}>
              <h3 className="font-medium text-ink">{title}</h3>
              <p className="mt-0.5 text-xs text-muted">{note}</p>
              <ul className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2">
                {coverage.items
                  .filter((item) => item.group === group)
                  .map((item) => (
                    <li key={item.key} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 text-ink [overflow-wrap:anywhere]">
                        {item.group === "weigh_in" ? (
                          <Link
                            href={`/pots/${item.potId}`}
                            className="underline underline-offset-2"
                          >
                            {item.label}
                          </Link>
                        ) : (
                          item.label
                        )}
                      </span>
                      <Pill tone={STATE_PILLS[item.state].tone} className="shrink-0">
                        {STATE_PILLS[item.state].text}
                      </Pill>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          <p className="text-xs text-muted">
            Bu liste gerçek kayıtlardan çıkarılır. Görev işaretlemek ölçüm sayılmaz.
          </p>
        </div>
      )}
    </Card>
  );
}

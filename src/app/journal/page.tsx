import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState, PageHeader } from "@/components/ui";
import type { PrismaClient } from "@/generated/prisma/client";
import { getEditorSession } from "@/lib/editor/guard";
import { addDays, dayBounds, istanbulDay } from "@/lib/experiment/calendar";
import { safeErrorCode } from "@/lib/experiment/pots";
import { getDailyCoverage } from "@/lib/journal/coverage";
import { getJournalPeriod } from "@/lib/journal/journal";
import { getExperimentSettings } from "@/lib/settings/store";
import { resolveViewMode } from "@/lib/view-mode";
import { journalHref, parseDayParam } from "./forms";
import { CoverageSection, EntriesSection, TasksSection } from "./sections";

export const metadata: Metadata = { title: "Günlük" };

const dayTitle = new Intl.DateTimeFormat("tr-TR", { dateStyle: "full", timeZone: "UTC" });

const buttonClass =
  "inline-flex h-10 items-center rounded-lg border border-line bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:border-line-hover";

/** Sections fail on their own; null is shown as an error with a retry. */
async function load<T>(
  section: string,
  read: (prisma: PrismaClient) => Promise<T>,
): Promise<T | null> {
  try {
    const { prisma } = await import("@/lib/db");
    return await read(prisma);
  } catch (error) {
    console.error(`[journal] ${section} read failed`, { code: safeErrorCode(error) });
    return null;
  }
}

function DayNavigation({ day, today }: { day: string; today: string }) {
  const previous = addDays(day, -1);
  const next = addDays(day, 1);
  return (
    <nav aria-label="Gün seçimi" className="mb-6 space-y-3">
      <h2 className="text-base font-semibold text-ink">
        {dayTitle.format(new Date(`${day}T00:00:00.000Z`))}
        {day === today ? <span className="font-normal text-muted"> (bugün)</span> : null}
      </h2>
      <div className="flex flex-wrap items-end gap-2">
        {dayBounds(previous) ? (
          <Link href={journalHref(previous)} className={buttonClass}>
            Önceki gün
          </Link>
        ) : null}
        {day !== today ? (
          <Link href="/journal" className={buttonClass}>
            Bugün
          </Link>
        ) : null}
        {dayBounds(next) ? (
          <Link href={journalHref(next)} className={buttonClass}>
            Sonraki gün
          </Link>
        ) : null}
        <form action="/journal" className="flex items-end gap-2">
          <input
            key={day}
            type="date"
            name="day"
            aria-label="Gün"
            required
            defaultValue={day}
            className="block h-10 min-w-0 rounded-lg border border-line bg-surface px-3 text-base text-ink transition-colors hover:border-line-hover"
          />
          <button type="submit" className={buttonClass}>
            Göster
          </button>
        </form>
      </div>
    </nav>
  );
}

export default async function JournalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const [params, mode] = await Promise.all([searchParams, resolveViewMode()]);
  const header = (
    <PageHeader title="Günlük" description="Yapılacaklar, gözlemler ve günün ölçümleri" />
  );

  if (mode === "demo") {
    return (
      <div>
        {header}
        <EmptyState
          title="Demo görünümündesiniz"
          description="Günlük kayıtları yalnızca canlı görünümde gösterilir. Demo için örnek kayıt üretilmez."
        />
      </div>
    );
  }

  const now = new Date();
  const day = parseDayParam(params.day, now);
  const [journal, coverage, editor] = await Promise.all([
    load("journal", (prisma) => {
      const range = dayBounds(day);
      if (!range) throw new RangeError("Invalid calendar day");
      return getJournalPeriod(prisma, range);
    }),
    load("coverage", async (prisma) =>
      getDailyCoverage(day, await getExperimentSettings(prisma), now, prisma),
    ),
    getEditorSession(),
  ]);
  const csrfToken = editor?.csrfToken ?? null;

  return (
    <div>
      {header}
      <DayNavigation day={day} today={istanbulDay(now)} />
      <div className="space-y-6">
        <TasksSection journal={journal} day={day} csrfToken={csrfToken} />
        <CoverageSection coverage={coverage} />
        <EntriesSection journal={journal} day={day} csrfToken={csrfToken} />
        <p className="text-xs text-muted">Adlar, görevler ve kayıtlar herkese açıktır.</p>
      </div>
    </div>
  );
}

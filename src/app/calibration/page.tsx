import type { Metadata } from "next";
import { connection } from "next/server";
import { CALIBRATIONS_HEADING_ID } from "@/app/watering/forms";
import type { Loaded } from "@/app/watering/sections";
import { EmptyState, PageHeader } from "@/components/ui";
import type { PrismaClient } from "@/generated/prisma/client";
import { CALIBRATION_KINDS } from "@/lib/calibration/contracts";
import { getCalibrationStats, listCalibrationTrials } from "@/lib/calibration/trials";
import { getEditorSession } from "@/lib/editor/guard";
import { safeErrorCode } from "@/lib/experiment/pots";
import { parsePageParam } from "@/lib/experiment/weights";
import { resolveViewMode } from "@/lib/view-mode";
import { getCalibrationPage } from "@/lib/watering/calibrations";
import { KIND_INFO, PUMP_PARAM, type HistoryPages } from "./forms";
import { PumpSection, TrialSection } from "./sections";

export const metadata: Metadata = { title: "Kalibrasyon" };

/** Sections fail on their own, and a failure is shown as an error. */
async function load<T>(
  section: string,
  read: (prisma: PrismaClient) => Promise<T>,
): Promise<Loaded<T>> {
  try {
    const { prisma } = await import("@/lib/db");
    return { ok: true, data: await read(prisma) };
  } catch (error) {
    console.error(`[calibration] ${section} read failed`, { code: safeErrorCode(error) });
    return { ok: false };
  }
}

export default async function CalibrationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const [params, mode] = await Promise.all([searchParams, resolveViewMode()]);
  const header = (
    <PageHeader title="Kalibrasyon" description="Denemeler, ortalamalar ve sapmalar" />
  );

  if (mode === "demo") {
    return (
      <div>
        {header}
        <EmptyState
          title="Demo görünümündesiniz"
          description="Kalibrasyon denemeleri yalnızca canlı görünümde gösterilir. Demo için örnek kayıt üretilmez."
        />
      </div>
    );
  }

  const pageOf = (param: string) => parsePageParam(params[param]);
  const [stats, pump, trials, editor] = await Promise.all([
    load("stats", getCalibrationStats),
    load("pump", (prisma) => getCalibrationPage(prisma, pageOf(PUMP_PARAM))),
    Promise.all(
      CALIBRATION_KINDS.map(async (kind) => ({
        kind,
        history: await load(kind, (prisma) =>
          listCalibrationTrials(prisma, kind, pageOf(KIND_INFO[kind].param)),
        ),
      })),
    ),
    getEditorSession(),
  ]);

  const shared = {
    stats,
    csrfToken: editor?.csrfToken ?? null,
    pages: Object.fromEntries(
      [PUMP_PARAM, ...CALIBRATION_KINDS.map((kind) => KIND_INFO[kind].param)].map((param) => [
        param,
        pageOf(param),
      ]),
    ) satisfies HistoryPages,
  };
  const links = [
    { headingId: CALIBRATIONS_HEADING_ID, title: "Pompa debisi" },
    ...CALIBRATION_KINDS.map((kind) => KIND_INFO[kind]),
  ];

  return (
    <div>
      {header}
      <nav aria-label="Kalibrasyon bölümleri" className="mb-4">
        <ul className="flex flex-wrap gap-2 text-sm">
          {links.map(({ headingId, title }) => (
            <li key={headingId}>
              <a
                href={`#${headingId}`}
                className="inline-flex min-h-10 items-center rounded-lg border border-line bg-surface px-3 text-ink transition-colors hover:border-line-hover"
              >
                {title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <p className="mb-6 text-sm text-ink">
        Buradaki sonuçlar yalnızca bilgi verir. Eski ölçümler değişmez, cihaza hiçbir değer
        gönderilmez.
      </p>
      <div className="space-y-6">
        <PumpSection {...shared} history={pump} />
        {trials.map(({ kind, history }) => (
          <TrialSection key={kind} {...shared} kind={kind} history={history} />
        ))}
        <p className="text-xs text-muted">Kayıtlardaki adlar ve notlar herkese açıktır.</p>
      </div>
    </div>
  );
}

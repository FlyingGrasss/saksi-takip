import type { Metadata } from "next";
import { connection } from "next/server";
import { EmptyState, PageHeader } from "@/components/ui";
import type { PrismaClient } from "@/generated/prisma/client";
import { getEditorSession } from "@/lib/editor/guard";
import { getPotSummaries, parsePotId, safeErrorCode } from "@/lib/experiment/pots";
import { parsePageParam } from "@/lib/experiment/weights";
import { resolvePumpEstimate } from "@/lib/settings/pump-estimate";
import { getExperimentSettings } from "@/lib/settings/store";
import { resolveViewMode } from "@/lib/view-mode";
import { getCalibrationPage, getFlowStats } from "@/lib/watering/calibrations";
import { getDailyWater, getPotWateringTotals, getWateringPage } from "@/lib/watering/waterings";
import type { PotOption, WateringQuery } from "./forms";
import {
  CalibrationSection,
  HistorySection,
  NeedSection,
  TotalsSection,
  type Loaded,
} from "./sections";

export const metadata: Metadata = { title: "Sulama" };

const POT_IDS = [1, 2, 3, 4, 5, 6];

/** Sections fail on their own, and a failure is shown as an error. */
async function load<T>(
  section: string,
  read: (prisma: PrismaClient) => Promise<T>,
): Promise<Loaded<T>> {
  try {
    const { prisma } = await import("@/lib/db");
    return { ok: true, data: await read(prisma) };
  } catch (error) {
    console.error(`[watering] ${section} read failed`, { code: safeErrorCode(error) });
    return { ok: false };
  }
}

export default async function WateringPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const [params, mode] = await Promise.all([searchParams, resolveViewMode()]);
  const header = (
    <PageHeader title="Sulama" description="Su ihtiyacı, sulama kayıtları ve pompa debisi" />
  );

  if (mode === "demo") {
    return (
      <div>
        {header}
        <EmptyState
          title="Demo görünümündesiniz"
          description="Sulama kayıtları yalnızca canlı görünümde gösterilir. Demo için örnek kayıt üretilmez."
        />
      </div>
    );
  }

  const query: WateringQuery = {
    pot: typeof params.saksi === "string" ? parsePotId(params.saksi) : null,
    page: parsePageParam(params.sayfa),
    dayPage: parsePageParam(params.gun),
    trialPage: parsePageParam(params.deneme),
  };

  const [pots, totals, flow, settings, history, daily, trials, editor] = await Promise.all([
    load("pots", () => getPotSummaries()),
    load("totals", getPotWateringTotals),
    load("flow", getFlowStats),
    load("settings", getExperimentSettings),
    load("history", (prisma) => getWateringPage(prisma, query.pot, query.page)),
    load("daily", (prisma) => getDailyWater(prisma, query.dayPage)),
    load("trials", (prisma) => getCalibrationPage(prisma, query.trialPage)),
    getEditorSession(),
  ]);
  const csrfToken = editor?.csrfToken ?? null;
  const estimate = resolvePumpEstimate(settings, flow);

  // Without the pot rows the channel number still identifies each pot.
  const options: PotOption[] = pots.ok
    ? pots.data.map((pot) => ({
        id: pot.id,
        label: pot.name ?? `${pot.number}. Saksı`,
        suggestion:
          pot.currentWeightG !== null && pot.lastWeighedAt !== null
            ? { grams: pot.currentWeightG, measuredAt: pot.lastWeighedAt }
            : null,
      }))
    : POT_IDS.map((id) => ({ id, label: `Kanal ${id}`, suggestion: null }));
  const labels = new Map(options.map(({ id, label }) => [id, label]));

  return (
    <div>
      {header}
      <div className="space-y-6">
        <NeedSection pots={pots} labels={labels} estimate={estimate} totals={totals} />
        <HistorySection history={history} pots={options} query={query} csrfToken={csrfToken} />
        <TotalsSection totals={totals} daily={daily} labels={labels} query={query} />
        <CalibrationSection
          flow={flow}
          estimate={estimate}
          trials={trials}
          query={query}
          csrfToken={csrfToken}
        />
        <p className="text-xs text-muted">Kayıtlardaki adlar ve notlar herkese açıktır.</p>
      </div>
    </div>
  );
}

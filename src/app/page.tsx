import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { DashboardLive } from "@/components/dashboard/dashboard-live";
import {
  NotificationSummary,
  PanelSummary,
  SummarySkeleton,
} from "@/components/dashboard/panel-summary";
import { toPotProfiles, type PotProfiles } from "@/components/dashboard/profiles";
import { DemoBanner, PageHeader } from "@/components/ui";
import { loadDeviceState } from "@/lib/device-status";
import { getPotSummaries, safeErrorCode, type PotSummary } from "@/lib/experiment/pots";
import type { Loaded } from "@/lib/notifications/evaluate";
import { loadNotifications, loadSettings } from "@/lib/notifications/load";
import { getEarlierValues, getSnapshot } from "@/lib/readings";
import type { LastValid, Reading } from "@/lib/types";
import { resolveViewMode } from "@/lib/view-mode";

// The panel always reflects the current request.

export const metadata: Metadata = {
  title: "Panel",
};

/** Fails on its own, so missing weights cannot hide the sensor data. */
async function loadPots(): Promise<Loaded<PotSummary[]>> {
  try {
    return { ok: true, value: await getPotSummaries() };
  } catch (error) {
    console.error("[panel] pot summaries read failed", { code: safeErrorCode(error) });
    return { ok: false };
  }
}

function toProfiles(pots: Loaded<PotSummary[]>): PotProfiles {
  if (!pots.ok) return { status: "error" };
  try {
    return { status: "ready", items: toPotProfiles(pots.value) };
  } catch (error) {
    console.error("[panel] pot summaries are incomplete", { code: safeErrorCode(error) });
    return { status: "error" };
  }
}

/** Null is a failed search, never "no earlier value". */
async function loadEarlierValues(latest: Reading | null): Promise<Partial<LastValid> | null> {
  try {
    return await getEarlierValues(latest);
  } catch (error) {
    console.error("[panel] earlier values read failed", { code: safeErrorCode(error) });
    return null;
  }
}

export default async function Page() {
  await connection();
  const mode = await resolveViewMode();
  const header = <PageHeader title="Panel" description="6 saksı · son 1 saat" />;

  if (mode === "demo") {
    return (
      <>
        {header}
        <DemoBanner />
        <p className="mb-4 text-xs text-muted">
          Deney günü ve bildirimler yalnızca canlı görünümde gösterilir.
        </p>
        {/* The key drops polled state and the running request when the view changes. */}
        <DashboardLive
          key={mode}
          initialSnapshot={await getSnapshot(60, mode)}
          initialDevice={null}
          earlierValues={{}}
          offlineAfterSeconds={null}
          pots={{ status: "demo" }}
        />
      </>
    );
  }

  const [snapshot, pots, device, settings] = await Promise.all([
    getSnapshot(60, mode),
    loadPots(),
    loadDeviceState(mode),
    loadSettings(),
  ]);
  const earlierValues = await loadEarlierValues(snapshot.latest);
  // Not awaited: the measurements must not wait for the notification queries.
  const report = loadNotifications({ settings, pots, device });

  return (
    <>
      {header}
      <PanelSummary settings={settings}>
        <Suspense fallback={<SummarySkeleton />}>
          <NotificationSummary report={report} />
        </Suspense>
      </PanelSummary>
      <DashboardLive
        key={mode}
        initialSnapshot={snapshot}
        initialDevice={device}
        earlierValues={earlierValues}
        offlineAfterSeconds={settings.ok ? settings.value.offlineAfterSeconds : null}
        pots={toProfiles(pots)}
      />
    </>
  );
}

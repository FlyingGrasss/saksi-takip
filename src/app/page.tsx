import type { Metadata } from "next";
import { connection } from "next/server";
import { DashboardLive } from "@/components/dashboard/dashboard-live";
import { toPotProfiles, type PotProfiles } from "@/components/dashboard/profiles";
import { DemoBanner, PageHeader } from "@/components/ui";
import { loadDeviceState } from "@/lib/device-status";
import { getPotSummaries, safeErrorCode } from "@/lib/experiment/pots";
import { getSnapshot } from "@/lib/readings";
import { resolveViewMode, type ViewMode } from "@/lib/view-mode";

// The panel always reflects the current request.

export const metadata: Metadata = {
  title: "Panel",
};

/** Fails on its own, so missing weights cannot hide the sensor data. */
async function loadProfiles(mode: ViewMode): Promise<PotProfiles> {
  if (mode === "demo") return { status: "demo" };
  try {
    return { status: "ready", items: toPotProfiles(await getPotSummaries()) };
  } catch (error) {
    console.error("[panel] pot summaries read failed", { code: safeErrorCode(error) });
    return { status: "error" };
  }
}

export default async function Page() {
  await connection();
  const mode = await resolveViewMode();
  const [snapshot, pots, device] = await Promise.all([
    getSnapshot(60, mode),
    loadProfiles(mode),
    loadDeviceState(mode),
  ]);

  return (
    <>
      <PageHeader title="Panel" description="6 saksı · son 1 saat" />
      {mode === "demo" ? <DemoBanner /> : null}
      {/* The key drops polled state and the running request when the view changes. */}
      <DashboardLive key={mode} initialSnapshot={snapshot} initialDevice={device} pots={pots} />
    </>
  );
}

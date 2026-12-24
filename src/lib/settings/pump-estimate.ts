import type { FlowStats } from "@/lib/watering/flow";
import type { ExperimentSettingsDto } from "./contracts";

// Pure and client-safe. Information only: nothing here can reach the pump.

type Read<T> = { ok: true; data: T } | { ok: false };

export type PumpEstimate = {
  /** "manual" is the flow typed in the settings; label it as such. */
  source: "manual" | "trials";
  mlPerSecond: number;
  /** Too few trials; never set for a manual flow. */
  rough: boolean;
};

/**
 * The flow behind the estimated pump time: the manual flow, else the trial
 * mean, else null. A failed settings read stays a failure, because the trial
 * mean could silently replace a manual flow.
 */
export function resolvePumpEstimate(
  settings: Read<Pick<ExperimentSettingsDto, "pumpFlowOverrideMlPerSecond">>,
  flow: Read<FlowStats | null>,
): Read<PumpEstimate | null> {
  if (!settings.ok) return { ok: false };
  const manual = settings.data.pumpFlowOverrideMlPerSecond;
  if (manual !== null) {
    return { ok: true, data: { source: "manual", mlPerSecond: Number(manual), rough: false } };
  }
  if (!flow.ok) return { ok: false };
  return {
    ok: true,
    data: flow.data && {
      source: "trials",
      mlPerSecond: flow.data.mean,
      rough: flow.data.rough,
    },
  };
}

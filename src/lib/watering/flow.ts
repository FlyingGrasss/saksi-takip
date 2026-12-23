// Pure and client-safe. Information only: nothing here can reach the pump.

/** The estimate uses the mean of this many newest trials. */
export const FLOW_TRIAL_COUNT = 5;
/** With fewer trials than this the estimate is marked as rough. */
export const MIN_RELIABLE_TRIALS = 3;

export type FlowTrial = { seconds: string | number; milliliters: string | number };

export type FlowStats = {
  n: number;
  /** Mean of the trial flows, mL per second. */
  mean: number;
  /** Sample standard deviation (n - 1); null with a single trial. */
  sd: number | null;
  /** Coefficient of variation, percent. */
  cvPct: number | null;
  rough: boolean;
};

export function trialFlow({ seconds, milliliters }: FlowTrial): number | null {
  const flow = Number(milliliters) / Number(seconds);
  return Number.isFinite(flow) && flow > 0 ? flow : null;
}

/** Pass trials newest first; only the first FLOW_TRIAL_COUNT count. Null without trials. */
export function flowStats(trials: readonly FlowTrial[]): FlowStats | null {
  const flows = trials
    .slice(0, FLOW_TRIAL_COUNT)
    .map(trialFlow)
    .filter((flow) => flow !== null);
  const n = flows.length;
  if (n === 0) return null;

  const mean = flows.reduce((sum, flow) => sum + flow, 0) / n;
  const squares = flows.reduce((sum, flow) => sum + (flow - mean) ** 2, 0);
  const sd = n > 1 ? Math.sqrt(squares / (n - 1)) : null;
  return {
    n,
    mean,
    sd,
    cvPct: sd === null ? null : (sd / mean) * 100,
    rough: n < MIN_RELIABLE_TRIALS,
  };
}

/** Null when the missing water or the flow is unknown. */
export function pumpSecondsFor(
  deficitMl: number | null,
  flowMlPerSecond: number | null,
): number | null {
  if (deficitMl === null || flowMlPerSecond === null || !(flowMlPerSecond > 0)) return null;
  return deficitMl / flowMlPerSecond;
}

export type WaterNeed = "needed" | "enough" | "unknown";

export function waterNeed(deficitMl: number | null): WaterNeed {
  if (deficitMl === null) return "unknown";
  return deficitMl > 0 ? "needed" : "enough";
}

/** Weight gain in grams (1 g = 1 mL) and how far it is from the entered water. */
export function weightCheck(
  beforeWeightG: string | null,
  afterWeightG: string | null,
  actualMl: string | null,
): { gainG: number; minusActualMl: number | null } | null {
  if (!beforeWeightG || !afterWeightG) return null;
  // Whole hundredths, so 0.1 + 0.2 style noise never shows up.
  const hundredths = (value: string) => Math.round(Number(value) * 100);
  const gain = hundredths(afterWeightG) - hundredths(beforeWeightG);
  if (!Number.isFinite(gain)) return null;
  return {
    gainG: gain / 100,
    minusActualMl: actualMl ? (gain - hundredths(actualMl)) / 100 : null,
  };
}

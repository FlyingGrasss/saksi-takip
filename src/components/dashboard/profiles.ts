import { formatAmount, formatWeighTime } from "@/app/pots/[id]/forms";
import { MOISTURE_GROUP_LABELS } from "@/lib/experiment/contracts";
import type { PotSummary } from "@/lib/experiment/pots";
import { POT_COUNT } from "@/lib/pots";
import { NO_DATA } from "./helpers";

// Runs in the server page, so the client bundle gets text instead of zod.

/** Display text for one pot card; missing values already read "Veri yok". */
export type PotProfile = {
  /** Electrode channel, 1 to 6; also the /pots/[id] route id. */
  id: number;
  /** Editable label number, not the channel. */
  number: number;
  title: string;
  group: string;
  currentWeight: string;
  targetWeight: string;
  waterDeficit: string;
  lastWeighedAt: string;
};

export type PotProfiles =
  | { status: "demo" }
  | { status: "error" }
  | { status: "ready"; items: PotProfile[] };

const withUnit = (value: string | number | null, unit: string) =>
  value === null ? NO_DATA : `${formatAmount(value)} ${unit}`;

export function toPotProfile(summary: PotSummary): PotProfile {
  return {
    id: summary.id,
    number: summary.number,
    title: summary.name ?? `${summary.number}. Saksı`,
    group: summary.moistureGroup ? MOISTURE_GROUP_LABELS[summary.moistureGroup] : NO_DATA,
    currentWeight: withUnit(summary.currentWeightG, "g"),
    targetWeight: withUnit(summary.targetWeightG, "g"),
    waterDeficit: withUnit(summary.waterDeficitMl, "mL"),
    lastWeighedAt: summary.lastWeighedAt ? formatWeighTime(summary.lastWeighedAt) : NO_DATA,
  };
}

/** The migration seeds six rows, so fewer means a broken setup, not empty data. */
export function toPotProfiles(summaries: PotSummary[]): PotProfile[] {
  if (summaries.length !== POT_COUNT) throw new Error("Expected six pots");
  return summaries.map(toPotProfile);
}

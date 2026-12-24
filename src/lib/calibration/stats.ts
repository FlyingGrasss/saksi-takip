import { DRY_SOIL_G, type CalibrationKind, type CalibrationTrialDto } from "./contracts";

// Pure and client-safe. Information only: nothing here changes a stored
// reading or reaches the device.

export type Summary = {
  n: number;
  mean: number;
  /** Sample standard deviation (n - 1); null with a single trial. */
  sd: number | null;
};

export function summarize(values: readonly number[]): Summary | null {
  const n = values.length;
  if (n === 0) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / n;
  const squares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  return { n, mean, sd: n > 1 ? Math.sqrt(squares / (n - 1)) : null };
}

/** Rounded to the six stored decimals, so 0.3 - 0.1 style noise never shows up. */
const minus = (a: string | number, b: string | number) =>
  Number((Number(a) - Number(b)).toFixed(6)) + 0;

export type Quantity = {
  label: string;
  unit: string;
  /** Most decimals worth showing. */
  digits: number;
  /** A difference, shown with its sign. */
  signed: boolean;
};

/** The results of one trial, in display order. */
export function trialResults(trial: CalibrationTrialDto): (Quantity & { value: number })[] {
  switch (trial.kind) {
    case "SOIL_MOISTURE": {
      const raw = { unit: "ham", digits: 1, signed: false };
      return [
        { ...raw, label: "Kuru", value: trial.dryAdcCount },
        { ...raw, label: "Islak", value: trial.wetAdcCount },
      ];
    }
    case "SOIL_WATER_HOLDING": {
      const kept = minus(trial.drainedWetSoilG, DRY_SOIL_G);
      const grams = { digits: 2, signed: false };
      return [
        { ...grams, label: "Tutulan su", unit: "g", value: kept },
        {
          ...grams,
          label: "100 g kuru toprak başına",
          unit: "g/100 g",
          value: (kept / DRY_SOIL_G) * 100,
        },
      ];
    }
    case "FILTER_CONTROL": {
      const quantity = { unit: trial.filterUnit, digits: 6, signed: false };
      return [
        { ...quantity, label: "Önce", value: Number(trial.filterBefore) },
        { ...quantity, label: "Sonra", value: Number(trial.filterAfter) },
        {
          ...quantity,
          label: "Fark (sonra − önce)",
          signed: true,
          value: minus(trial.filterAfter, trial.filterBefore),
        },
      ];
    }
    case "ADS1115_MULTIMETER":
      return [
        {
          label: "Fark (ADS1115 − multimetre)",
          unit: "mV",
          digits: 2,
          signed: true,
          value: minus(trial.adsMv, trial.multimeterMv),
        },
      ];
  }
}

export type CalibrationGroup = {
  key: string;
  kind: CalibrationKind;
  seriesLabel: string;
  /** Filter metric and unit; null for the other kinds. */
  filter: { metric: string; unit: string } | null;
  adsChannel: number | null;
  n: number;
  results: (Quantity & { summary: Summary })[];
  /** Whole numbers to type into the firmware by hand; soil moisture only. */
  firmware: { dryRaw: number; wetRaw: number } | null;
};

/**
 * Mean and deviation per set of comparable trials: same kind and series, and
 * the same filter metric and unit or the same ADS channel. Pass every trial;
 * groups come out in the order of their first trial.
 */
export function calibrationGroups(trials: readonly CalibrationTrialDto[]): CalibrationGroup[] {
  const sets = new Map<string, [CalibrationTrialDto, ...CalibrationTrialDto[]]>();
  for (const trial of trials) {
    const key = JSON.stringify([
      trial.kind,
      trial.seriesLabel,
      ...(trial.kind === "FILTER_CONTROL" ? [trial.filterMetric, trial.filterUnit] : []),
      ...(trial.kind === "ADS1115_MULTIMETER" ? [trial.adsChannel] : []),
    ]);
    const set = sets.get(key);
    if (set) set.push(trial);
    else sets.set(key, [trial]);
  }

  return [...sets].map(([key, set]) => {
    const [first] = set;
    const rows = set.map(trialResults);
    const results = trialResults(first).flatMap(({ label, unit, digits, signed }, index) => {
      const summary = summarize(rows.flatMap((row) => row[index]?.value ?? []));
      return summary ? [{ label, unit, digits, signed, summary }] : [];
    });
    const [dry, wet] = results;
    return {
      key,
      kind: first.kind,
      seriesLabel: first.seriesLabel,
      filter:
        first.kind === "FILTER_CONTROL"
          ? { metric: first.filterMetric, unit: first.filterUnit }
          : null,
      adsChannel: first.kind === "ADS1115_MULTIMETER" ? first.adsChannel : null,
      n: set.length,
      results,
      firmware:
        first.kind === "SOIL_MOISTURE" && dry && wet
          ? { dryRaw: Math.round(dry.summary.mean), wetRaw: Math.round(wet.summary.mean) }
          : null,
    };
  });
}

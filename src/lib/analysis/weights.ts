const MINUTE = 60_000;
const DAY = 86_400_000;

/** Voltages this close to a weigh-in, before or after, are averaged for it. */
export const PAIR_WINDOW_MINUTES = 10;
/** Scaling a shorter interval to a day would mostly magnify scale error. */
export const MIN_LOSS_INTERVAL_MINUTES = 60;

export type WeighIn = {
  id: string;
  /** Electrode channel, 1 to 6. */
  potId: number;
  grams: number;
  /** Epoch milliseconds. */
  at: number;
  createdAt: number;
};

/** One channel over an exact period; both ends are included. */
export type VoltageWindow = { potId: number; from: number; to: number };
/** Average of the `n` readings in a window. */
export type WindowMean = { mv: number; n: number };

export type WeightPair = { potId: number; at: number; grams: number; mv: number; n: number };

/** Same rule as the pot's current weight: newest createdAt, then highest id. */
function replaces(entry: WeighIn, known: WeighIn) {
  return entry.createdAt === known.createdAt
    ? entry.id > known.id
    : entry.createdAt > known.createdAt;
}

/** Oldest first. Of several entries of one pot at one instant, only the valid one stays. */
export function orderWeighIns(weighIns: readonly WeighIn[]): WeighIn[] {
  const unique = new Map<string, WeighIn>();
  for (const entry of weighIns) {
    if (!Number.isFinite(entry.grams) || !Number.isFinite(entry.at)) continue;
    const key = `${entry.potId}:${entry.at}`;
    const known = unique.get(key);
    if (!known || replaces(entry, known)) unique.set(key, entry);
  }
  return [...unique.values()].sort((a, b) => a.at - b.at || a.potId - b.potId);
}

export function weighInWindows(weighIns: readonly WeighIn[]): VoltageWindow[] {
  return weighIns.map(({ potId, at }) => ({
    potId,
    from: at - PAIR_WINDOW_MINUTES * MINUTE,
    to: at + PAIR_WINDOW_MINUTES * MINUTE,
  }));
}

/** `means[i]` belongs to `weighIns[i]`; weigh-ins without readings are dropped and counted. */
export function pairWeightsWithVoltage(
  weighIns: readonly WeighIn[],
  means: ReadonlyArray<WindowMean | null>,
): { pairs: WeightPair[]; dropped: number } {
  const pairs = weighIns.flatMap(({ potId, at, grams }, index): WeightPair[] => {
    const mean = means[index];
    return mean ? [{ potId, at, grams, ...mean }] : [];
  });
  return { pairs, dropped: weighIns.length - pairs.length };
}

export type LossInterval = { potId: number; from: number; to: number; gramsPerDay: number };

/**
 * Loss between consecutive weigh-ins of the same pot, scaled to 24 hours.
 * A watering at the same instant as a weigh-in excludes the intervals on both
 * sides, because the order of the two is unknown.
 */
export function dailyWaterLoss(
  weighIns: readonly WeighIn[],
  waterings: ReadonlyArray<{ potId: number; at: number }>,
): {
  intervals: LossInterval[];
  /** Contains a recorded watering, whichever way the weight went. */
  watered: number;
  /** Weight went up without a recorded watering. */
  increases: number;
  tooShort: number;
} {
  const previous = new Map<number, WeighIn>();
  const intervals: LossInterval[] = [];
  let watered = 0;
  let increases = 0;
  let tooShort = 0;

  for (const entry of orderWeighIns(weighIns)) {
    const { potId, at: to } = entry;
    const before = previous.get(potId);
    previous.set(potId, entry);
    if (!before) continue;

    const from = before.at;
    const loss = before.grams - entry.grams;
    if (waterings.some((item) => item.potId === potId && item.at >= from && item.at <= to)) {
      watered += 1;
    } else if (loss < 0) increases += 1;
    else if (to - from < MIN_LOSS_INTERVAL_MINUTES * MINUTE) tooShort += 1;
    else intervals.push({ potId, from, to, gramsPerDay: (loss * DAY) / (to - from) });
  }
  return { intervals, watered, increases, tooShort };
}

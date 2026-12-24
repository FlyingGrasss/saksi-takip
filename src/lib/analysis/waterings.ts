import type { VoltageWindow, WindowMean } from "./weights";

const MINUTE = 60_000;

export const WATERING_WINDOW_MINUTES = 30;
/** Left out on each side of the watering, inside the 30 minutes. */
export const WATERING_GAP_MINUTES = 5;

export type WateringEvent = { id: string; potId: number; at: number };

/**
 * Waterings with from <= at < to whose windows are free of another watering of
 * the same pot. `events` should reach one window beyond the range on both sides.
 * One whose later window has not ended by `now` waits: its average would change.
 */
export function selectWaterings(
  events: readonly WateringEvent[],
  from: number,
  to: number,
  now: number,
) {
  const inRange = events
    .filter(({ at }) => at >= from && at < to)
    .sort((a, b) => a.at - b.at || a.potId - b.potId);
  const separate = inRange.filter(
    (event) =>
      !events.some(
        (other) =>
          other.id !== event.id &&
          other.potId === event.potId &&
          Math.abs(other.at - event.at) <= WATERING_WINDOW_MINUTES * MINUTE,
      ),
  );
  const selected = separate.filter(({ at }) => at + WATERING_WINDOW_MINUTES * MINUTE <= now);
  return {
    selected,
    overlapping: inRange.length - separate.length,
    unfinished: separate.length - selected.length,
  };
}

/** Two windows per watering: before, then after. */
export function wateringWindows(waterings: readonly WateringEvent[]): VoltageWindow[] {
  const far = WATERING_WINDOW_MINUTES * MINUTE;
  const near = WATERING_GAP_MINUTES * MINUTE;
  return waterings.flatMap(({ potId, at }) => [
    { potId, from: at - far, to: at - near },
    { potId, from: at + near, to: at + far },
  ]);
}

export type WateringComparison = {
  id: string;
  potId: number;
  at: number;
  before: WindowMean;
  after: WindowMean;
  /** After minus before, in mV. */
  difference: number;
};

/** `means` has the order of `wateringWindows`. */
export function compareWaterings(
  waterings: readonly WateringEvent[],
  means: ReadonlyArray<WindowMean | null>,
): { comparisons: WateringComparison[]; withoutReadings: number } {
  const comparisons = waterings.flatMap((event, index): WateringComparison[] => {
    const before = means[index * 2];
    const after = means[index * 2 + 1];
    return before && after ? [{ ...event, before, after, difference: after.mv - before.mv }] : [];
  });
  return { comparisons, withoutReadings: waterings.length - comparisons.length };
}

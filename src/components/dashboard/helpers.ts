import type { Reading } from "@/lib/types";

/** Reads one electrode channel, tolerating short or malformed rows. */
export function channelValue(
  reading: Reading | null | undefined,
  index: number,
): number | null {
  const value = reading?.electrodeMv?.[index];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** All finite samples for one channel, oldest to newest. */
export function finiteChannelValues(readings: Reading[], index: number): number[] {
  const values: number[] = [];
  for (const reading of readings) {
    const value = channelValue(reading, index);
    if (value !== null) values.push(value);
  }
  return values;
}

/**
 * Channel values aligned with the reading timeline. Missing samples become NaN
 * so the chart keeps a shared x-axis instead of shifting points together.
 */
export function alignedChannelValues(readings: Reading[], index: number): number[] {
  return readings.map((reading) => channelValue(reading, index) ?? Number.NaN);
}

export function channelExtent(
  readings: Reading[],
  index: number,
): { min: number; max: number } | null {
  const values = finiteChannelValues(readings, index);
  if (values.length === 0) return null;

  let min = values[0];
  let max = values[0];
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
}

/** Fewer values than this never produce a statistic. */
export const MIN_SAMPLES = 3;

export type Description = {
  n: number;
  /** Null when n < MIN_SAMPLES. */
  mean: number | null;
  min: number | null;
  max: number | null;
  /** Sample standard deviation (n - 1). 0 for two or more equal values. */
  sd: number | null;
};

export type Fit = { slope: number; intercept: number; r: number; r2: number };
/** `fit` is null when n < MIN_SAMPLES or either variable never changes. */
export type FitResult = { n: number; fit: Fit | null };

const isNumber = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

const average = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

function bounds(values: number[]) {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
}

export function describe(input: ReadonlyArray<number | null | undefined>): Description {
  const values = input.filter(isNumber);
  const n = values.length;
  const { min, max } = bounds(values);
  // Compared by range: rounding can leave a constant series a tiny variance.
  const constant = n >= 2 && min === max;
  if (n < MIN_SAMPLES) return { n, mean: null, min: null, max: null, sd: constant ? 0 : null };
  if (constant) return { n, mean: min, min, max, sd: 0 };

  const mean = average(values);
  const squares = values.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  return { n, mean, min, max, sd: Math.sqrt(squares / (n - 1)) };
}

/** Least squares line y = slope * x + intercept, with Pearson r. */
export function linearFit(
  points: ReadonlyArray<readonly [number | null, number | null, ...unknown[]]>,
): FitResult {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of points) {
    if (!isNumber(x) || !isNumber(y)) continue;
    xs.push(x);
    ys.push(y);
  }
  const n = xs.length;
  if (n < MIN_SAMPLES) return { n, fit: null };

  const xRange = bounds(xs);
  const yRange = bounds(ys);
  if (xRange.min === xRange.max || yRange.min === yRange.max) return { n, fit: null };

  const xMean = average(xs);
  const yMean = average(ys);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let index = 0; index < n; index += 1) {
    const dx = xs[index] - xMean;
    const dy = ys[index] - yMean;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  const slope = sxy / sxx;
  const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  const fit = { slope, intercept: yMean - slope * xMean, r, r2: r * r };
  return { n, fit: Object.values(fit).every(Number.isFinite) ? fit : null };
}

/** Mean of the values that exist, or null when none do. */
export function meanOf(input: ReadonlyArray<number | null | undefined>): number | null {
  const values = input.filter(isNumber);
  return values.length > 0 ? average(values) : null;
}

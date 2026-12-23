type Grams = string | number | null | undefined;

function toHundredths(value: Grams): number | null {
  if (value === null || value === undefined || value === "") return null;
  const grams = Number(value);
  return Number.isFinite(grams) ? Math.round(grams * 100) : null;
}

/**
 * Water needed to bring a pot back to its target weight, in millilitres
 * (1 g = 1 mL). Information only: nothing in the app acts on this number.
 */
export function waterDeficitMl(targetWeightG: Grams, currentWeightG: Grams): number | null {
  const target = toHundredths(targetWeightG);
  const current = toHundredths(currentWeightG);
  if (target === null || current === null) return null;
  return Math.max(0, target - current) / 100;
}

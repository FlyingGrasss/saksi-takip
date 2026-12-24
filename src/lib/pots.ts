export const POTS = [
  { index: 0, name: "1. Saksı", color: "#166534" },
  { index: 1, name: "2. Saksı", color: "#1d4ed8" },
  { index: 2, name: "3. Saksı", color: "#b45309" },
  { index: 3, name: "4. Saksı", color: "#9d174d" },
  { index: 4, name: "5. Saksı", color: "#0f766e" },
  { index: 5, name: "6. Saksı", color: "#6d28d9" },
] as const;

export const POT_COUNT = POTS.length;

export function potByIndex(index: number) {
  return POTS.find((pot) => pot.index === index) ?? null;
}

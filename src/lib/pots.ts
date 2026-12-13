export const POTS = [
  { index: 0, name: "1. Saksı", color: "#166534", band: [520, 760] as const },
  { index: 1, name: "2. Saksı", color: "#1d4ed8", band: [440, 660] as const },
  { index: 2, name: "3. Saksı", color: "#b45309", band: [610, 830] as const },
  { index: 3, name: "4. Saksı", color: "#9d174d", band: [500, 700] as const },
  { index: 4, name: "5. Saksı", color: "#0f766e", band: [520, 740] as const },
  { index: 5, name: "6. Saksı", color: "#6d28d9", band: [480, 700] as const },
] as const;

export const POT_COUNT = POTS.length;

export function potByIndex(index: number) {
  return POTS.find((pot) => pot.index === index) ?? null;
}

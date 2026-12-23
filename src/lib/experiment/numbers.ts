export type DecimalOptions = {
  /** Digits allowed before the separator, leading zeros excluded. */
  integerDigits: number;
  /** Digits allowed after the separator. */
  fractionDigits: number;
  allowNegative?: boolean;
};

/**
 * Reads one user-typed decimal with a single "," or "." separator and returns a
 * canonical "." string, or null. Grouping is never accepted and extra precision
 * is rejected instead of rounded, so "1.234" fails for a two-digit field.
 */
export function parseDecimal(input: string, options: DecimalOptions): string | null {
  const match = /^(-?)([0-9]{1,40})(?:[.,]([0-9]{1,40}))?$/.exec(input.trim());
  if (!match) return null;

  const integer = (match[2] ?? "").replace(/^0+(?=[0-9])/, "");
  const typedFraction = match[3] ?? "";
  if (typedFraction.length > options.fractionDigits) return null;
  if (integer !== "0" && integer.length > options.integerDigits) return null;

  const fraction = typedFraction.replace(/0+$/, "");
  const value = fraction ? `${integer}.${fraction}` : integer;
  if (match[1] !== "-" || value === "0") return value;
  return options.allowNegative ? `-${value}` : null;
}

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

/** True for a real calendar day written as YYYY-MM-DD, years 2000 to 2100. */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  if (year < MIN_YEAR || year > MAX_YEAR) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const istanbulFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Istanbul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function istanbulWallTime(date: Date): string {
  const parts = new Map(
    istanbulFormat.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return (
    `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}` +
    `T${parts.get("hour")}:${parts.get("minute")}:${parts.get("second")}`
  );
}

/** Istanbul was UTC+2 in winter until 2016 and has been UTC+3 since. */
const OFFSET_HOURS = [3, 2] as const;

/**
 * Converts a `datetime-local` value (YYYY-MM-DDTHH:mm, optional seconds) typed
 * in Istanbul time to UTC. Returns null for invalid dates and for wall times
 * skipped by a clock change; a repeated wall time resolves to the first one.
 */
export function istanbulToUtc(value: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  if (!match || !isCalendarDate(match[1] ?? "")) return null;

  const wall = `${match[1]}T${match[2]}:${match[3]}:${match[4] ?? "00"}`;
  const asUtc = new Date(`${wall}.000Z`).getTime();
  for (const offset of OFFSET_HOURS) {
    const candidate = new Date(asUtc - offset * 3_600_000);
    if (istanbulWallTime(candidate) === wall) return candidate;
  }
  return null;
}

/** Value for a `datetime-local` input, in Istanbul time with minute precision. */
export function utcToIstanbulInput(date: Date): string {
  return istanbulWallTime(date).slice(0, 16);
}

import { isCalendarDate, istanbulToUtc, utcToIstanbulInput } from "./numbers";

// Client-safe. Days are YYYY-MM-DD in Istanbul time, years 2000 to 2100.

/** Half-open: a record belongs to the range when start <= instant < end. */
export type InstantRange = { start: Date; end: Date };
export type WeekRange = InstantRange & {
  /** Monday. */
  firstDay: string;
  /** Sunday. */
  lastDay: string;
};

/** The Istanbul calendar day of an instant. */
export function istanbulDay(instant: Date): string {
  return utcToIstanbulInput(instant).slice(0, 10);
}

/** Moves a calendar day by whole days. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function rangeBetween(firstDay: string, dayAfter: string): InstantRange | null {
  const start = istanbulToUtc(`${firstDay}T00:00`);
  const end = istanbulToUtc(`${dayAfter}T00:00`);
  return start && end ? { start, end } : null;
}

/** One Istanbul day as [start, end); null for an invalid day. */
export function dayBounds(day: string): InstantRange | null {
  return isCalendarDate(day) ? rangeBetween(day, addDays(day, 1)) : null;
}

/** The Monday to Sunday week containing `day` as [start, end); null for an invalid day. */
export function weekBounds(day: string): WeekRange | null {
  if (!isCalendarDate(day)) return null;
  const sinceMonday = (new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7;
  const firstDay = addDays(day, -sinceMonday);
  const range = rangeBetween(firstDay, addDays(firstDay, 7));
  return range && { ...range, firstDay, lastDay: addDays(firstDay, 6) };
}

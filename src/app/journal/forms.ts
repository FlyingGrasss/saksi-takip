import { formatWeighTime } from "@/app/pots/[id]/forms";
import { dayBounds, istanbulDay } from "@/lib/experiment/calendar";
import { istanbulToUtc, utcToIstanbulInput } from "@/lib/experiment/numbers";
import {
  JOURNAL_KINDS,
  JOURNAL_KIND_LABELS,
  type JournalEntryDto,
  type JournalKind,
  type JournalTaskDto,
} from "@/lib/journal/contracts";

// Pure conversions between stored values, form fields and request payloads.
// Field names equal payload keys, so server errors land on them.

export const TASKS_HEADING_ID = "yapilacaklar";
export const ENTRIES_HEADING_ID = "gunluk-kayitlari";

/** Added only when an editor presses the button, never by themselves. */
export const USUAL_TASKS = [
  "Saksıları tart",
  "Elektrotları kontrol et",
  "Su deposunu kontrol et",
] as const;
/** Shown as who added them: one press asks for no name. */
export const USUAL_TASKS_ADDED_BY = "Hazır liste";

/** The usual tasks that this day's list does not have yet. */
export function missingUsualTasks(titles: readonly string[]): string[] {
  return USUAL_TASKS.filter((title) => !titles.includes(title));
}

/** `?day=`; anything that is not a usable day falls back to today in Istanbul. */
export function parseDayParam(value: string | string[] | undefined, now: Date): string {
  return typeof value === "string" && dayBounds(value) ? value : istanbulDay(now);
}

export const journalHref = (day: string) => `/journal?day=${day}`;

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

/** A stored time as Istanbul wall time, with its seconds. */
export const wallTime = (iso: string) =>
  `${utcToIstanbulInput(new Date(iso))}:${new Date(iso).toISOString().slice(17, 19)}`;

export type EntryFields = {
  /** Blank until chosen. */
  kind: JournalKind | "";
  occurredAt: string;
  recordedBy: string;
  body: string;
};

/** On another day than today the time stays blank instead of being guessed. */
export function entryFormValues(
  entry: JournalEntryDto | null,
  day: string,
  now: Date,
): EntryFields {
  const blankTime = day === istanbulDay(now) ? utcToIstanbulInput(now) : "";
  return {
    kind: entry?.kind ?? "",
    occurredAt: entry ? utcToIstanbulInput(new Date(entry.occurredAt)) : blankTime,
    recordedBy: entry?.recordedBy ?? "",
    body: entry?.body ?? "",
  };
}

export function entryFormToFields(
  form: FormData,
  original: Pick<JournalEntryDto, "occurredAt"> | null = null,
): EntryFields {
  const kind = text(form, "kind");
  const occurredAt = text(form, "occurredAt");
  // The input has no seconds, so an untouched time must keep the stored ones.
  const untouched =
    original !== null && occurredAt === utcToIstanbulInput(new Date(original.occurredAt));
  return {
    kind: JOURNAL_KINDS.find((item) => item === kind) ?? "",
    occurredAt: untouched ? wallTime(original.occurredAt) : occurredAt,
    recordedBy: text(form, "recordedBy"),
    body: text(form, "body"),
  };
}

export function describeEntry({ kind, occurredAt }: EntryFields): string {
  const label = kind ? JOURNAL_KIND_LABELS[kind] : "Kayıt";
  const time = istanbulToUtc(occurredAt);
  return time ? `${label}, ${formatWeighTime(time.toISOString())}` : label;
}

export type TaskFields = { day: string; title: string; addedBy: string };

export const taskFormToFields = (form: FormData, day: string): TaskFields => ({
  day,
  title: text(form, "title"),
  addedBy: text(form, "addedBy"),
});

/** A corrected title keeps the tick. */
export const taskEditToFields = (form: FormData, task: JournalTaskDto) => ({
  title: text(form, "title"),
  addedBy: text(form, "addedBy"),
  completedBy: task.completedBy,
  completedAt: task.completedAt && wallTime(task.completedAt),
});

/** Ticks an open task with the form's name and time, or removes the tick. */
export const taskToggleToFields = (form: FormData, task: JournalTaskDto) => ({
  title: task.title,
  addedBy: task.addedBy,
  completedBy: task.completedAt ? null : text(form, "completedBy"),
  completedAt: task.completedAt ? null : text(form, "completedAt"),
});

import { z } from "zod";
import { isCalendarDate, istanbulToUtc } from "@/lib/experiment/numbers";

// Client-safe: shared by forms and route handlers. Limits match the columns of
// "journal_entries" and "journal_tasks".

export const JOURNAL_KINDS = ["OBSERVATION", "PROBLEM", "INTERVENTION"] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

export const JOURNAL_KIND_LABELS: Record<JournalKind, string> = {
  OBSERVATION: "Gözlem",
  PROBLEM: "Sorun",
  INTERVENTION: "Müdahale",
};

export const MAX_BODY = 2000;
export const MAX_TITLE = 160;
export const MAX_NAME = 80;

const requiredText = (max: number) =>
  z
    .string()
    // Browsers send line breaks as CRLF but count them as one character.
    .transform((value) => value.replace(/\r\n/g, "\n").trim())
    .pipe(
      z
        .string()
        .min(1, "Bu alan zorunlu.")
        .max(max, `En fazla ${max} karakter olabilir.`)
        .refine((value) => !value.includes("\0"), "Geçersiz karakter içeriyor."),
    );

/** Istanbul wall time from a `datetime-local` input; becomes a UTC ISO string. */
const pastTime = z.string().transform((value, ctx) => {
  const date = istanbulToUtc(value);
  const message = !date
    ? "Geçerli bir tarih ve saat girin."
    : date.getTime() > Date.now() + 5 * 60_000
      ? "Zaman gelecekte olamaz."
      : null;
  if (!date || message) {
    ctx.addIssue({ code: "custom", message: message ?? "Geçersiz değer." });
    return z.NEVER;
  }
  return date.toISOString();
});

const operationId = z.uuid("Geçersiz işlem kimliği.").toLowerCase();
const expectedVersion = z.int().min(1).max(2_147_483_647);

const entryFields = {
  kind: z.enum(JOURNAL_KINDS, "Kayıt türünü seçin."),
  occurredAt: pastTime,
  recordedBy: requiredText(MAX_NAME),
  body: requiredText(MAX_BODY),
};

export const entryCreateSchema = z.strictObject({ id: operationId, ...entryFields });
export const entryUpdateSchema = z.strictObject({ expectedVersion, ...entryFields });

const taskFields = { title: requiredText(MAX_TITLE), addedBy: requiredText(MAX_NAME) };

export const taskCreateSchema = z.strictObject({
  id: operationId,
  day: z.string().refine(isCalendarDate, "Geçerli bir gün girin."),
  ...taskFields,
});

/** Always the whole task. Both completion fields are set, or both are null. */
export const taskUpdateSchema = z
  .strictObject({
    expectedVersion,
    ...taskFields,
    completedBy: requiredText(MAX_NAME).nullable(),
    completedAt: pastTime.nullable(),
  })
  .superRefine(({ completedBy, completedAt }, ctx) => {
    if ((completedBy === null) === (completedAt === null)) return;
    ctx.addIssue({
      code: "custom",
      path: [completedBy === null ? "completedBy" : "completedAt"],
      message: "Bu alan zorunlu.",
    });
  });

export const journalDeleteSchema = z.strictObject({ expectedVersion });

export type EntryCreateInput = z.output<typeof entryCreateSchema>;
export type EntryUpdateInput = z.output<typeof entryUpdateSchema>;
export type TaskCreateInput = z.output<typeof taskCreateSchema>;
export type TaskUpdateInput = z.output<typeof taskUpdateSchema>;

/** Times are UTC ISO strings. */
export type JournalEntryDto = {
  id: string;
  kind: JournalKind;
  occurredAt: string;
  recordedBy: string;
  body: string;
  /** Ids and slots only, never the image bytes. */
  photos: { id: string; photoSlot: number | null }[];
  version: number;
};

export type JournalTaskDto = {
  id: string;
  /** Istanbul calendar day, YYYY-MM-DD. */
  day: string;
  title: string;
  addedBy: string;
  completedAt: string | null;
  completedBy: string | null;
  version: number;
};

import type { PrismaClient } from "@/generated/prisma/client";
import { istanbulDay, type InstantRange } from "@/lib/experiment/calendar";
import { photoInclude } from "@/lib/experiment/photos";
import {
  changeRecord,
  createWithReceipt,
  requestDigest,
  type ChangeResult,
  type CreateResult,
} from "@/lib/experiment/write";
import type {
  EntryCreateInput,
  EntryUpdateInput,
  JournalEntryDto,
  JournalTaskDto,
  TaskCreateInput,
  TaskUpdateInput,
} from "./contracts";

// Server only. Journal entries and daily tasks.

export type JournalChangeResult = { status: "ok" | "conflict" | "missing" };

const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const bump = { version: { increment: 1 } } as const;

export const JOURNAL_LIMIT = 200;

export type JournalPeriod = {
  /** Newest first. */
  entries: JournalEntryDto[];
  /** By day, then in the order they were added. */
  tasks: JournalTaskDto[];
  /** True when the range holds more rows than were returned. */
  moreEntries: boolean;
  moreTasks: boolean;
};

/**
 * Entries that happened in [start, end) and the tasks of the Istanbul days it
 * touches, at most `limit` of each. Live view only; throws when a read fails.
 */
export async function getJournalPeriod(
  prisma: PrismaClient,
  { start, end }: InstantRange,
  limit: number = JOURNAL_LIMIT,
): Promise<JournalPeriod> {
  const entries = await prisma.journalEntry.findMany({
    where: { occurredAt: { gte: start, lt: end } },
    include: photoInclude,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });
  const tasks = await prisma.journalTask.findMany({
    where: {
      day: {
        gte: toDate(istanbulDay(start)),
        lte: toDate(istanbulDay(new Date(end.getTime() - 1))),
      },
    },
    orderBy: [{ day: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
  });
  return {
    entries: entries.slice(0, limit).map((row) => ({
      id: row.id,
      kind: row.kind,
      occurredAt: row.occurredAt.toISOString(),
      recordedBy: row.recordedBy,
      body: row.body,
      photos: row.assets.map(({ id, photoSlot }) => ({ id, photoSlot })),
      version: row.version,
    })),
    tasks: tasks.slice(0, limit).map((row) => ({
      id: row.id,
      day: row.day.toISOString().slice(0, 10),
      title: row.title,
      addedBy: row.addedBy,
      completedAt: row.completedAt?.toISOString() ?? null,
      completedBy: row.completedBy,
      version: row.version,
    })),
    moreEntries: entries.length > limit,
    moreTasks: tasks.length > limit,
  };
}

/** The write already checked id and version; this only explains a refusal. */
async function explain(
  result: ChangeResult,
  find: () => Promise<{ id: string } | null>,
): Promise<JournalChangeResult> {
  if (result.status === "ok") return result;
  return { status: (await find()) ? "conflict" : "missing" };
}

const findEntry = (prisma: PrismaClient, id: string) => () =>
  prisma.journalEntry.findUnique({ where: { id }, select: { id: true } });
const findTask = (prisma: PrismaClient, id: string) => () =>
  prisma.journalTask.findUnique({ where: { id }, select: { id: true } });

export function createEntry(prisma: PrismaClient, input: EntryCreateInput): Promise<CreateResult> {
  return createWithReceipt(
    prisma,
    { id: input.id, kind: "JOURNAL_ENTRY", requestDigest: requestDigest(input) },
    (tx) => tx.journalEntry.create({ data: input }),
  );
}

export async function updateEntry(
  prisma: PrismaClient,
  id: string,
  { expectedVersion, ...data }: EntryUpdateInput,
): Promise<JournalChangeResult> {
  const where = { id, version: expectedVersion };
  const result = await changeRecord(prisma, {
    entity: "JOURNAL_ENTRY",
    id,
    read: (tx) => tx.journalEntry.findFirst({ where, include: photoInclude }),
    after: () => data,
    write: (tx) => tx.journalEntry.updateMany({ where, data: { ...data, ...bump } }),
  });
  return explain(result, findEntry(prisma, id));
}

/** Its photos go with it. */
export async function deleteEntry(
  prisma: PrismaClient,
  id: string,
  expectedVersion: number,
): Promise<JournalChangeResult> {
  const where = { id, version: expectedVersion };
  const result = await changeRecord(prisma, {
    entity: "JOURNAL_ENTRY",
    id,
    read: (tx) => tx.journalEntry.findFirst({ where, include: photoInclude }),
    after: () => null,
    write: (tx) => tx.journalEntry.deleteMany({ where }),
  });
  return explain(result, findEntry(prisma, id));
}

export function createTask(prisma: PrismaClient, input: TaskCreateInput): Promise<CreateResult> {
  return createWithReceipt(
    prisma,
    { id: input.id, kind: "JOURNAL_TASK", requestDigest: requestDigest(input) },
    (tx) => tx.journalTask.create({ data: { ...input, day: toDate(input.day) } }),
  );
}

/** Edits, ticks and unticks. The day of a task never changes. */
export async function updateTask(
  prisma: PrismaClient,
  id: string,
  { expectedVersion, ...data }: TaskUpdateInput,
): Promise<JournalChangeResult> {
  const where = { id, version: expectedVersion };
  const result = await changeRecord(prisma, {
    entity: "JOURNAL_TASK",
    id,
    read: (tx) => tx.journalTask.findFirst({ where }),
    after: () => data,
    write: (tx) => tx.journalTask.updateMany({ where, data: { ...data, ...bump } }),
  });
  return explain(result, findTask(prisma, id));
}

export async function deleteTask(
  prisma: PrismaClient,
  id: string,
  expectedVersion: number,
): Promise<JournalChangeResult> {
  const where = { id, version: expectedVersion };
  const result = await changeRecord(prisma, {
    entity: "JOURNAL_TASK",
    id,
    read: (tx) => tx.journalTask.findFirst({ where }),
    after: () => null,
    write: (tx) => tx.journalTask.deleteMany({ where }),
  });
  return explain(result, findTask(prisma, id));
}

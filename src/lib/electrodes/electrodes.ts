import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { istanbulDay, type InstantRange } from "@/lib/experiment/calendar";
import type { ChangeOutcome, CreateOutcome, Rejection } from "@/lib/experiment/phase3-http";
import { photoInclude } from "@/lib/experiment/photos";
import {
  changeInTransaction,
  changeRecord,
  createWithReceipt,
  requestDigest,
} from "@/lib/experiment/write";
import type {
  ElectrodeCreateInput,
  ElectrodeDto,
  ElectrodePosition,
  ElectrodeUpdateInput,
} from "./contracts";

export { massLoss, type ElectrodeDto, type MassLoss } from "./contracts";

// Server only. The client is a parameter so tests can use a throwaway database;
// callers pass `prisma` from "@/lib/db".

type Tx = Prisma.TransactionClient;
type Row = Prisma.ElectrodeGetPayload<{ include: typeof photoInclude }>;

const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
/** `@db.Date` values arrive as UTC midnight of the stored day. */
const toDay = (date: Date) => date.toISOString().slice(0, 10);
const dayText = (day: string) => day.split("-").reverse().join(".");

export function toElectrodeDto(row: Row): ElectrodeDto {
  return {
    id: row.id,
    potId: row.potId,
    position: row.position,
    material: row.material,
    lengthMm: row.lengthMm.toFixed(),
    widthMm: row.widthMm?.toFixed() ?? null,
    thicknessMm: row.thicknessMm?.toFixed() ?? null,
    diameterMm: row.diameterMm?.toFixed() ?? null,
    contactAreaMm2: row.contactAreaMm2?.toFixed() ?? null,
    startMassG: row.startMassG.toFixed(),
    endMassG: row.endMassG?.toFixed() ?? null,
    oxidationNote: row.oxidationNote,
    fittedOn: toDay(row.fittedOn),
    replacedOn: row.replacedOn && toDay(row.replacedOn),
    photos: row.assets,
    version: row.version,
  };
}

/** By pot and position, newest first. Without a filter: every electrode ever fitted. */
export async function listElectrodes(
  prisma: PrismaClient,
  filter: { potId?: number | null; currentOnly?: boolean } = {},
): Promise<ElectrodeDto[]> {
  const rows = await prisma.electrode.findMany({
    where: {
      ...(filter.potId ? { potId: filter.potId } : {}),
      ...(filter.currentOnly ? { replacedOn: null } : {}),
    },
    include: photoInclude,
    orderBy: [{ potId: "asc" }, { position: "asc" }, { fittedOn: "desc" }, { id: "desc" }],
  });
  return rows.map(toElectrodeDto);
}

export type ElectrodeChange = {
  electrode: ElectrodeDto;
  /** Which of its two dates lie in the period; at least one is true. */
  fitted: boolean;
  replaced: boolean;
};

/** Electrodes fitted or replaced on an Istanbul day touched by [start, end). */
export async function listElectrodeChanges(
  prisma: PrismaClient,
  range: InstantRange,
): Promise<ElectrodeChange[]> {
  if (range.start >= range.end) return [];
  const first = istanbulDay(range.start);
  const last = istanbulDay(new Date(range.end.getTime() - 1));
  const within = { gte: toDate(first), lte: toDate(last) };
  const rows = await prisma.electrode.findMany({
    where: { OR: [{ fittedOn: within }, { replacedOn: within }] },
    include: photoInclude,
    orderBy: [{ potId: "asc" }, { position: "asc" }, { fittedOn: "asc" }, { id: "asc" }],
  });
  const inside = (day: string | null) => day !== null && day >= first && day <= last;
  return rows.map(toElectrodeDto).map((electrode) => ({
    electrode,
    fitted: inside(electrode.fittedOn),
    replaced: inside(electrode.replacedOn),
  }));
}

/** Thrown to roll back everything, including the create receipt. */
class Refused extends Error {
  readonly rejection: Rejection;

  constructor(code: string, message: string, field?: string) {
    super(code);
    // Never 409: the shared create dialog reads that as "already saved".
    this.rejection = {
      status: "rejected",
      code,
      message,
      httpStatus: 422,
      ...(field ? { fieldErrors: { [field]: message } } : {}),
    };
  }
}

async function refusable<T>(work: Promise<T>): Promise<T | Rejection> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof Refused) return error.rejection;
    throw error;
  }
}

/** Taken before every check, so two writers cannot both see a free position. */
async function lockPot(tx: Tx, potId: number): Promise<void> {
  // Weaker than FOR UPDATE only towards foreign keys: weigh-ins need not wait.
  await tx.$queryRaw`SELECT "id" FROM "pots" WHERE "id" = ${potId} FOR NO KEY UPDATE`;
}

/** An electrode holds its position for [fittedOn, replacedOn), so a handover day is free. */
async function checkPositionIsFree(
  tx: Tx,
  slot: {
    id: string;
    potId: number;
    position: ElectrodePosition;
    fittedOn: Date;
    replacedOn: Date | null;
  },
): Promise<void> {
  const other = await tx.electrode.findFirst({
    where: {
      id: { not: slot.id },
      potId: slot.potId,
      position: slot.position,
      OR: [{ replacedOn: null }, { replacedOn: { gt: slot.fittedOn } }],
      ...(slot.replacedOn ? { fittedOn: { lt: slot.replacedOn } } : {}),
    },
    orderBy: { fittedOn: "asc" },
    select: { fittedOn: true, replacedOn: true },
  });
  if (!other) return;
  const from = dayText(toDay(other.fittedOn));
  throw new Refused(
    "electrode_overlap",
    other.replacedOn
      ? `Bu konumda ${from} – ${dayText(toDay(other.replacedOn))} arasında başka bir elektrot kayıtlı.`
      : `Bu konumda ${from} tarihinden beri başka bir elektrot takılı.`,
    "fittedOn",
  );
}

/** Closes the fitted electrode on the day the new one goes in. */
async function closePrevious(
  tx: Tx,
  previous: { id: string; version: number; endMassG: string | null },
  next: { potId: number; position: ElectrodePosition; fittedOn: Date },
): Promise<void> {
  const where = { id: previous.id, version: previous.version };
  const data = {
    replacedOn: next.fittedOn,
    ...(previous.endMassG === null ? {} : { endMassG: previous.endMassG }),
  };
  const result = await changeInTransaction(tx, {
    entity: "ELECTRODE",
    id: previous.id,
    read: async () => {
      const row = await tx.electrode.findFirst({
        where: { ...where, potId: next.potId, position: next.position, replacedOn: null },
      });
      if (row && next.fittedOn < row.fittedOn) {
        throw new Refused(
          "invalid_dates",
          `Yeni elektrot, eskisinin takıldığı ${dayText(toDay(row.fittedOn))} tarihinden önce takılmış olamaz.`,
          "fittedOn",
        );
      }
      return row;
    },
    after: () => data,
    write: () =>
      tx.electrode.updateMany({ where, data: { ...data, version: { increment: 1 } } }),
  });
  if (result.status !== "ok") {
    throw new Refused(
      "electrode_changed",
      "Değiştirilecek elektrot bu arada düzenlenmiş veya silinmiş. Sayfayı yenileyip tekrar deneyin.",
    );
  }
}

const toData = <T extends { fittedOn: string; replacedOn: string | null }>(fields: T) => ({
  ...fields,
  fittedOn: toDate(fields.fittedOn),
  replacedOn: fields.replacedOn === null ? null : toDate(fields.replacedOn),
});

export function createElectrode(
  prisma: PrismaClient,
  input: ElectrodeCreateInput,
): Promise<CreateOutcome> {
  const { replacesId, replacesVersion, previousEndMassG, ...fields } = input;
  const data = toData(fields);
  return refusable(
    createWithReceipt(
      prisma,
      { id: input.id, kind: "ELECTRODE", requestDigest: requestDigest(input) },
      async (tx) => {
        await lockPot(tx, data.potId);
        if (replacesId !== undefined && replacesVersion !== undefined) {
          await closePrevious(
            tx,
            { id: replacesId, version: replacesVersion, endMassG: previousEndMassG },
            data,
          );
        }
        await checkPositionIsFree(tx, data);
        await tx.electrode.create({ data, select: { id: true } });
      },
    ),
  );
}

/** A lost version is a conflict; a record that is gone is missing. */
async function explain(
  prisma: PrismaClient,
  id: string,
  result: ChangeOutcome,
): Promise<ChangeOutcome> {
  if (result.status !== "conflict") return result;
  const row = await prisma.electrode.findUnique({ where: { id }, select: { id: true } });
  return row ? result : { status: "missing" };
}

export async function updateElectrode(
  prisma: PrismaClient,
  id: string,
  input: ElectrodeUpdateInput,
): Promise<ChangeOutcome> {
  const { expectedVersion, ...fields } = input;
  const data = toData(fields);
  const where = { id, version: expectedVersion };
  const result = await refusable(
    changeRecord(prisma, {
      entity: "ELECTRODE",
      id,
      read: (tx) => tx.electrode.findFirst({ where }),
      after: () => data,
      write: async (tx) => {
        // Only the target pot: leaving a position cannot cause an overlap there.
        await lockPot(tx, data.potId);
        await checkPositionIsFree(tx, { id, ...data });
        return tx.electrode.updateMany({ where, data: { ...data, version: { increment: 1 } } });
      },
    }),
  );
  return explain(prisma, id, result);
}

/** Photos go with the record; the electrode before it stays closed. */
export async function deleteElectrode(
  prisma: PrismaClient,
  id: string,
  expectedVersion: number,
): Promise<ChangeOutcome> {
  const where = { id, version: expectedVersion };
  const result = await changeRecord(prisma, {
    entity: "ELECTRODE",
    id,
    read: (tx) => tx.electrode.findFirst({ where, include: photoInclude }),
    after: () => null,
    write: (tx) => tx.electrode.deleteMany({ where }),
  });
  return explain(prisma, id, result);
}

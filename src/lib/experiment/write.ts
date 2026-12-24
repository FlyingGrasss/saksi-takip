import { createHash, randomUUID } from "node:crypto";
import type { CreateReceiptKind, Prisma, PrismaClient } from "@/generated/prisma/client";
import type { PreparedAsset } from "./assets";
import { appendCorrection, changedFields, type AuditValues, type CorrectionEntity } from "./audit";
import type {
  LabCreateInput,
  LabParameterInput,
  LabUpdateInput,
  PotUpdateInput,
  WeightCreateInput,
  WeightUpdateInput,
} from "./contracts";

// Server only. The client is a parameter so these helpers can run against a
// throwaway database; route handlers pass `prisma` from "@/lib/db".

type Tx = Prisma.TransactionClient;

export type CreateResult =
  | { status: "created" | "replayed"; id: string }
  /** The operation id was already used for different content. */
  | { status: "conflict" };

/** "conflict": the row is gone or its version moved on. */
export type ChangeResult = { status: "ok" } | { status: "conflict" };
export type PotChangeResult = ChangeResult | { status: "number_taken" };

export const TRANSACTION = { maxWait: 5_000, timeout: 15_000 } as const;

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

/** Pass the uploaded bytes, not the re-encoded ones, so a retry hashes the same. */
export function requestDigest(input: unknown, upload: Uint8Array | null = null): string {
  const fileDigest = upload ? createHash("sha256").update(upload).digest("hex") : null;
  return createHash("sha256").update(canonicalJson([input, fileDigest])).digest("hex");
}

/**
 * Runs `create` once per operation id. The receipt insert waits for a parallel
 * insert of the same id, so two simultaneous retries cannot both create.
 */
export async function createWithReceipt(
  prisma: PrismaClient,
  receipt: { id: string; kind: CreateReceiptKind; requestDigest: string },
  create: (tx: Tx) => Promise<unknown>,
): Promise<CreateResult> {
  return prisma.$transaction(async (tx): Promise<CreateResult> => {
    const { count } = await tx.experimentCreateReceipt.createMany({
      data: [receipt],
      skipDuplicates: true,
    });
    if (count === 1) {
      await create(tx);
      return { status: "created", id: receipt.id };
    }

    const previous = await tx.experimentCreateReceipt.findUnique({ where: { id: receipt.id } });
    return previous?.kind === receipt.kind && previous.requestDigest === receipt.requestDigest
      ? { status: "replayed", id: previous.id }
      : { status: "conflict" };
  }, TRANSACTION);
}

export type RecordChange<Row extends { version: number }> = {
  entity: CorrectionEntity;
  id: string | number;
  /** The row at the expected version, or null when it is gone or moved on. */
  read: (tx: Tx) => Promise<Row | null>;
  /** The new values, may be partial; null deletes the record. */
  after: (row: Row) => AuditValues | null;
  /**
   * The update or delete, again with id and version in `where`. Child rows may
   * only be written once its count is 1.
   */
  write: (tx: Tx) => Promise<{ count: number }>;
};

/** `changeRecord` for callers that already have a transaction. */
export async function changeInTransaction<Row extends { version: number }>(
  tx: Tx,
  change: RecordChange<Row>,
): Promise<ChangeResult> {
  const before = await change.read(tx);
  if (!before) return { status: "conflict" };

  const after = change.after(before);
  if (after && changedFields(change.entity, before, after).length === 0) {
    // Nothing to write. The second read proves that the first one, which may
    // take several queries, did not mix two versions.
    return { status: (await change.read(tx)) ? "ok" : "conflict" };
  }

  // Every write moves the version, so winning here also proves that `before`
  // is exactly what was replaced.
  const { count } = await change.write(tx);
  if (count !== 1) return { status: "conflict" };
  await appendCorrection(tx, {
    entity: change.entity,
    entityId: change.id,
    fromVersion: before.version,
    before,
    after,
  });
  return { status: "ok" };
}

/**
 * Edits or deletes one existing record together with its history row: both are
 * stored or neither is. A save without changes keeps the version.
 */
export function changeRecord<Row extends { version: number }>(
  prisma: PrismaClient,
  change: RecordChange<Row>,
): Promise<ChangeResult> {
  return prisma.$transaction((tx) => changeInTransaction(tx, change), TRANSACTION);
}

const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

const parameterRows = (labResultId: string, parameters: LabParameterInput[]) =>
  parameters.map((parameter) => ({ labResultId, ...parameter }));

type AssetOwner = { potId: number } | { labResultId: string };

/** A replacement gets a new id, so an old asset URL never shows new content. */
type NewAsset = PreparedAsset & { id: string };

const withNewId = (asset: PreparedAsset | null): NewAsset | null =>
  asset && { id: randomUUID(), ...asset };

const assetInclude = { select: { id: true, mime: true } } as const;

/** The file as the history sees it after the change. */
const assetAfter = <T>(current: T, asset: NewAsset | null, remove: boolean) =>
  asset ? { id: asset.id, mime: asset.mime } : remove ? null : current;

async function changeAsset(
  tx: Tx,
  owner: AssetOwner,
  asset: NewAsset | null,
  remove: boolean,
) {
  if (asset || remove) await tx.experimentAsset.deleteMany({ where: owner });
  if (asset) await tx.experimentAsset.create({ data: { ...owner, ...asset }, select: { id: true } });
}

export function createWeightEntry(
  prisma: PrismaClient,
  input: WeightCreateInput,
): Promise<CreateResult> {
  return createWithReceipt(
    prisma,
    { id: input.id, kind: "WEIGHT_ENTRY", requestDigest: requestDigest(input) },
    (tx) => tx.weightEntry.create({ data: input }),
  );
}

/** `potId` comes from the URL: an entry of another pot never matches or moves. */
export function updateWeightEntry(
  prisma: PrismaClient,
  potId: number,
  id: string,
  input: WeightUpdateInput,
): Promise<ChangeResult> {
  const { expectedVersion, ...fields } = input;
  const where = { id, potId, version: expectedVersion };
  const data = { ...fields, potId };
  return changeRecord(prisma, {
    entity: "WEIGHT_ENTRY",
    id,
    read: (tx) => tx.weightEntry.findFirst({ where }),
    after: () => data,
    write: (tx) =>
      tx.weightEntry.updateMany({ where, data: { ...data, version: { increment: 1 } } }),
  });
}

export function deleteWeightEntry(
  prisma: PrismaClient,
  potId: number,
  id: string,
  expectedVersion: number,
): Promise<ChangeResult> {
  const where = { id, potId, version: expectedVersion };
  return changeRecord(prisma, {
    entity: "WEIGHT_ENTRY",
    id,
    read: (tx) => tx.weightEntry.findFirst({ where }),
    after: () => null,
    write: (tx) => tx.weightEntry.deleteMany({ where }),
  });
}

const labInclude = { parameters: true, asset: assetInclude } as const;

/** `upload` is the raw request file and `asset` its prepared form; pass both or neither. */
export function createLabResult(
  prisma: PrismaClient,
  input: LabCreateInput,
  file: { upload: Uint8Array; asset: PreparedAsset } | null = null,
): Promise<CreateResult> {
  const { id, parameters, analysisDate, ...fields } = input;
  return createWithReceipt(
    prisma,
    { id, kind: "LAB_RESULT", requestDigest: requestDigest(input, file?.upload) },
    async (tx) => {
      await tx.labResult.create({ data: { id, ...fields, analysisDate: toDate(analysisDate) } });
      await tx.labParameter.createMany({ data: parameterRows(id, parameters) });
      await changeAsset(tx, { labResultId: id }, withNewId(file?.asset ?? null), false);
    },
  );
}

export function updateLabResult(
  prisma: PrismaClient,
  id: string,
  input: LabUpdateInput,
  asset: PreparedAsset | null = null,
): Promise<ChangeResult> {
  const { expectedVersion, parameters, analysisDate, removeAsset, ...fields } = input;
  const where = { id, version: expectedVersion };
  const data = { ...fields, analysisDate: toDate(analysisDate) };
  const newAsset = withNewId(asset);
  return changeRecord(prisma, {
    entity: "LAB_RESULT",
    id,
    read: (tx) => tx.labResult.findFirst({ where, include: labInclude }),
    after: (row) => ({
      ...data,
      parameters,
      asset: assetAfter(row.asset, newAsset, removeAsset),
    }),
    write: async (tx) => {
      // The conditional update comes first: it locks the row for the child writes.
      const result = await tx.labResult.updateMany({
        where,
        data: { ...data, version: { increment: 1 } },
      });
      if (result.count === 1) {
        await tx.labParameter.deleteMany({ where: { labResultId: id } });
        await tx.labParameter.createMany({ data: parameterRows(id, parameters) });
        await changeAsset(tx, { labResultId: id }, newAsset, removeAsset);
      }
      return result;
    },
  });
}

/** Parameters and the PDF go with the row; the create receipt stays. */
export function deleteLabResult(
  prisma: PrismaClient,
  id: string,
  expectedVersion: number,
): Promise<ChangeResult> {
  const where = { id, version: expectedVersion };
  return changeRecord(prisma, {
    entity: "LAB_RESULT",
    id,
    read: (tx) => tx.labResult.findFirst({ where, include: labInclude }),
    after: () => null,
    write: (tx) => tx.labResult.deleteMany({ where }),
  });
}

class NumberTaken extends Error {}

export async function updatePot(
  prisma: PrismaClient,
  id: number,
  input: PotUpdateInput,
  asset: PreparedAsset | null = null,
): Promise<PotChangeResult> {
  const { expectedVersion, removeAsset, ...fields } = input;
  const where = { id, version: expectedVersion };
  const newAsset = withNewId(asset);
  try {
    return await changeRecord(prisma, {
      entity: "POT",
      id,
      read: (tx) => tx.pot.findFirst({ where, include: { asset: assetInclude } }),
      after: (row) => ({ ...fields, asset: assetAfter(row.asset, newAsset, removeAsset) }),
      write: async (tx) => {
        const result = await tx.pot
          .updateMany({ where, data: { ...fields, version: { increment: 1 } } })
          .catch((error: unknown) => {
            // `number` is the only unique column this statement can collide on.
            const taken = error instanceof Error && "code" in error && error.code === "P2002";
            throw taken ? new NumberTaken() : error;
          });
        if (result.count === 1) await changeAsset(tx, { potId: id }, newAsset, removeAsset);
        return result;
      },
    });
  } catch (error) {
    if (error instanceof NumberTaken) return { status: "number_taken" };
    throw error;
  }
}

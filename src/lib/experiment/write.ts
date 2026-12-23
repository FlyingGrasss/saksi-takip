import { createHash } from "node:crypto";
import type { CreateReceiptKind, Prisma, PrismaClient } from "@/generated/prisma/client";
import type { PreparedAsset } from "./assets";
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

const TRANSACTION = { maxWait: 5_000, timeout: 15_000 } as const;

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

const changed = (count: number): ChangeResult => ({ status: count === 1 ? "ok" : "conflict" });

const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

const parameterRows = (labResultId: string, parameters: LabParameterInput[]) =>
  parameters.map((parameter) => ({ labResultId, ...parameter }));

type AssetOwner = { potId: number } | { labResultId: string };

/** A replacement gets a new id, so an old asset URL never shows new content. */
async function changeAsset(
  tx: Tx,
  owner: AssetOwner,
  asset: PreparedAsset | null,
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
export async function updateWeightEntry(
  prisma: PrismaClient,
  potId: number,
  id: string,
  input: WeightUpdateInput,
): Promise<ChangeResult> {
  const { expectedVersion, ...data } = input;
  const { count } = await prisma.weightEntry.updateMany({
    where: { id, potId, version: expectedVersion },
    data: { ...data, potId, version: { increment: 1 } },
  });
  return changed(count);
}

export async function deleteWeightEntry(
  prisma: PrismaClient,
  potId: number,
  id: string,
  expectedVersion: number,
): Promise<ChangeResult> {
  const { count } = await prisma.weightEntry.deleteMany({
    where: { id, potId, version: expectedVersion },
  });
  return changed(count);
}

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
      await changeAsset(tx, { labResultId: id }, file?.asset ?? null, false);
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
  return prisma.$transaction(async (tx) => {
    // The conditional update comes first: it locks the row for the child writes.
    const { count } = await tx.labResult.updateMany({
      where: { id, version: expectedVersion },
      data: { ...fields, analysisDate: toDate(analysisDate), version: { increment: 1 } },
    });
    if (count === 1) {
      await tx.labParameter.deleteMany({ where: { labResultId: id } });
      await tx.labParameter.createMany({ data: parameterRows(id, parameters) });
      await changeAsset(tx, { labResultId: id }, asset, removeAsset);
    }
    return changed(count);
  }, TRANSACTION);
}

/** Parameters and the PDF go with the row; the create receipt stays. */
export async function deleteLabResult(
  prisma: PrismaClient,
  id: string,
  expectedVersion: number,
): Promise<ChangeResult> {
  const { count } = await prisma.labResult.deleteMany({ where: { id, version: expectedVersion } });
  return changed(count);
}

export async function updatePot(
  prisma: PrismaClient,
  id: number,
  input: PotUpdateInput,
  asset: PreparedAsset | null = null,
): Promise<PotChangeResult> {
  const { expectedVersion, removeAsset, ...fields } = input;
  try {
    return await prisma.$transaction(async (tx) => {
      const { count } = await tx.pot.updateMany({
        where: { id, version: expectedVersion },
        data: { ...fields, version: { increment: 1 } },
      });
      if (count === 1) await changeAsset(tx, { potId: id }, asset, removeAsset);
      return changed(count);
    }, TRANSACTION);
  } catch (error) {
    // `number` is the only unique column this transaction can collide on: the
    // asset insert follows a delete under the pot's row lock.
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      return { status: "number_taken" };
    }
    throw error;
  }
}

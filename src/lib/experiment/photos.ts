import { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { PreparedAsset } from "./assets";
import {
  TRANSACTION,
  changeInTransaction,
  createWithReceipt,
  requestDigest,
  type CreateResult,
} from "./write";

// Server only. Photos of electrodes and journal entries: up to three WebP files
// per record. Every photo change moves the record's version and its history.

export const PHOTO_SLOTS = [1, 2, 3] as const;
/** For all electrode and journal photos together. */
export const MAX_PHOTO_TOTAL_BYTES = 64 * 1024 * 1024;

export const photoOwnerSchema = z.strictObject({
  kind: z.enum(["electrode", "journal"]),
  id: z.uuid().toLowerCase(),
});
export type PhotoOwner = z.output<typeof photoOwnerSchema>;

/** "stale": the record's version moved on. "missing": no such record or photo. */
export type PhotoRefusal = { status: "stale" | "missing" | "slots_full" | "quota_full" };
export type AddPhotoResult = CreateResult | PhotoRefusal;
export type RemovePhotoResult = { status: "ok" } | PhotoRefusal;

type Tx = Prisma.TransactionClient;
type Photo = { id: string; photoSlot: number | null };

/** Thrown to roll back everything, including the create receipt. */
class PhotoRefused extends Error {
  readonly refusal: PhotoRefusal;
  constructor(status: PhotoRefusal["status"]) {
    super(status);
    this.refusal = { status };
  }
}

/** Include this when reading an electrode or journal entry: ids and slots, never bytes. */
export const photoInclude = {
  assets: { select: { id: true, photoSlot: true }, orderBy: { photoSlot: "asc" } },
} as const;

const bump = { version: { increment: 1 } } as const;

const OWNERS = {
  electrode: {
    entity: "ELECTRODE",
    key: (id: string) => ({ electrodeId: id }),
    find: (tx: Tx, id: string) => tx.electrode.findUnique({ where: { id }, include: photoInclude }),
    bump: (tx: Tx, id: string, version: number) =>
      tx.electrode.updateMany({ where: { id, version }, data: bump }),
  },
  journal: {
    entity: "JOURNAL_ENTRY",
    key: (id: string) => ({ journalEntryId: id }),
    find: (tx: Tx, id: string) =>
      tx.journalEntry.findUnique({ where: { id }, include: photoInclude }),
    bump: (tx: Tx, id: string, version: number) =>
      tx.journalEntry.updateMany({ where: { id, version }, data: bump }),
  },
} as const;

async function changePhotos(
  tx: Tx,
  owner: PhotoOwner,
  expectedVersion: number,
  next: (photos: Photo[]) => Photo[],
  write: () => Promise<void>,
): Promise<void> {
  const { entity, find, bump: bumpVersion } = OWNERS[owner.kind];
  const result = await changeInTransaction(tx, {
    entity,
    id: owner.id,
    read: async () => {
      const row = await find(tx, owner.id);
      if (!row) throw new PhotoRefused("missing");
      return row.version === expectedVersion ? row : null;
    },
    after: (row) => ({ assets: next(row.assets) }),
    write: async () => {
      const changed = await bumpVersion(tx, owner.id, expectedVersion);
      if (changed.count === 1) await write();
      return changed;
    },
  });
  if (result.status !== "ok") throw new PhotoRefused("stale");
}

/** Taken last and held to the end, so parallel uploads cannot pass the cap together. */
async function checkQuota(tx: Tx, addedBytes: number): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('experiment_photo_quota'))`;
  const [stored] = await tx.$queryRaw<{ bytes: string }[]>`
    SELECT COALESCE(SUM(octet_length("bytes")), 0)::text AS "bytes"
    FROM "experiment_assets"
    WHERE "electrodeId" IS NOT NULL OR "journalEntryId" IS NOT NULL
  `;
  if (Number(stored?.bytes ?? 0) + addedBytes > MAX_PHOTO_TOTAL_BYTES) {
    throw new PhotoRefused("quota_full");
  }
}

async function refusable<T>(task: Promise<T>): Promise<T | PhotoRefusal> {
  try {
    return await task;
  } catch (error) {
    if (error instanceof PhotoRefused) return error.refusal;
    throw error;
  }
}

/**
 * Adds one photo in the first free slot; `id` is the operation id and becomes
 * the asset id. `upload` is the raw file and `asset` its preparePotImage result.
 */
export function addPhoto(
  prisma: PrismaClient,
  input: {
    id: string;
    owner: PhotoOwner;
    expectedVersion: number;
    upload: Uint8Array;
    asset: PreparedAsset;
  },
): Promise<AddPhotoResult> {
  const { id, owner, expectedVersion, upload, asset } = input;
  // The version is left out: a retry of a stored photo is still a replay.
  const digest = requestDigest({ id, owner }, upload);
  return refusable(
    createWithReceipt(prisma, { id, kind: "EXPERIMENT_PHOTO", requestDigest: digest }, (tx) => {
      let photoSlot = 0;
      return changePhotos(
        tx,
        owner,
        expectedVersion,
        (photos) => {
          const free = PHOTO_SLOTS.find((slot) => photos.every((it) => it.photoSlot !== slot));
          if (!free) throw new PhotoRefused("slots_full");
          photoSlot = free;
          return [...photos, { id, photoSlot }];
        },
        async () => {
          await checkQuota(tx, asset.bytes.byteLength);
          await tx.experimentAsset.create({
            data: { id, ...OWNERS[owner.kind].key(owner.id), photoSlot, ...asset },
            select: { id: true },
          });
        },
      );
    }),
  );
}

/** Removes one photo of this record; a photo of another record is "missing". */
export function removePhoto(
  prisma: PrismaClient,
  input: { photoId: string; owner: PhotoOwner; expectedVersion: number },
): Promise<RemovePhotoResult> {
  const { photoId, owner, expectedVersion } = input;
  return refusable(
    prisma.$transaction(async (tx) => {
      await changePhotos(
        tx,
        owner,
        expectedVersion,
        (photos) => {
          const left = photos.filter((photo) => photo.id !== photoId);
          if (left.length === photos.length) throw new PhotoRefused("missing");
          return left;
        },
        async () => {
          await tx.experimentAsset.deleteMany({
            where: { id: photoId, ...OWNERS[owner.kind].key(owner.id) },
          });
        },
      );
      return { status: "ok" as const };
    }, TRANSACTION),
  );
}

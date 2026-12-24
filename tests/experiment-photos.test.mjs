import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import sharp from "sharp";

// The database, editor guard and view mode are stubs: nothing here connects.
const src = new URL("../src/", import.meta.url);
const stubs = {
  "@/lib/db": "export const prisma = globalThis.__photoTest.db;",
  "@/lib/editor/guard":
    "export const requireEditorWrite = async () => globalThis.__photoTest.guard;",
  "@/lib/view-mode": "export const resolveViewMode = async () => globalThis.__photoTest.mode;",
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in stubs) {
      const url = `data:text/javascript,${encodeURIComponent(stubs[specifier])}`;
      return { url, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, src).href, context);
    }
    const isBareSibling = /^\.\/[\w-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const uuid = (digit) => `00000000-0000-4000-8000-00000000000${digit}`;
const OWNER = { kind: "electrode", id: uuid(9) };

/** One electrode with its photos; a failed transaction restores the old state. */
let state;
const reset = () => {
  state = { version: 1, assets: [], receipts: [], corrections: [], otherBytes: 0 };
};
reset();
const owned = ({ where }) => where.id === OWNER.id;
const db = {
  $transaction: async (run) => {
    const saved = structuredClone(state);
    try {
      return await run(db);
    } catch (error) {
      state = saved;
      throw error;
    }
  },
  $executeRaw: async () => 0,
  $queryRaw: async () => [
    { bytes: String(state.assets.reduce((sum, { bytes }) => sum + bytes.length, state.otherBytes)) },
  ],
  electrode: {
    findUnique: async (args) =>
      owned(args)
        ? {
            id: OWNER.id,
            potId: 2,
            version: state.version,
            assets: state.assets.map(({ id, photoSlot }) => ({ id, photoSlot })),
          }
        : null,
    updateMany: async (args) => {
      if (!owned(args) || args.where.version !== state.version) return { count: 0 };
      state.version += 1;
      return { count: 1 };
    },
  },
  experimentAsset: {
    create: async ({ data }) => state.assets.push(data),
    deleteMany: async ({ where }) => {
      assert.equal(where.electrodeId, OWNER.id);
      state.assets = state.assets.filter(({ id }) => id !== where.id);
    },
  },
  experimentCreateReceipt: {
    createMany: async ({ data: [receipt] }) => {
      if (state.receipts.some(({ id }) => id === receipt.id)) return { count: 0 };
      state.receipts.push(receipt);
      return { count: 1 };
    },
    findUnique: async ({ where }) => state.receipts.find(({ id }) => id === where.id) ?? null,
  },
  experimentCorrection: { create: async ({ data }) => state.corrections.push(data) },
};
globalThis.__photoTest = { db, guard: { ok: true }, mode: "live" };

const photos = await import("../src/lib/experiment/photos.ts");
const collection = await import("../src/app/api/experiment-assets/route.ts");
const item = await import("../src/app/api/experiment-assets/[id]/route.ts");

const upload = new Uint8Array([1, 2, 3]);
const asset = { mime: "WEBP", bytes: new Uint8Array(10) };
const add = (digit, expectedVersion, extra = {}) =>
  photos.addPhoto(db, { id: uuid(digit), owner: OWNER, expectedVersion, upload, asset, ...extra });

test("photos fill three slots, and a removed slot is used again", async () => {
  reset();
  for (const digit of [1, 2, 3]) assert.equal((await add(digit, digit)).status, "created");
  assert.deepEqual(state.assets.map(({ photoSlot }) => photoSlot), [1, 2, 3]);
  assert.equal((await add(4, 4)).status, "slots_full");
  assert.deepEqual([state.version, state.receipts.length], [4, 3]);

  const remove = { photoId: uuid(2), owner: OWNER, expectedVersion: 4 };
  assert.equal((await photos.removePhoto(db, remove)).status, "ok");
  assert.equal((await photos.removePhoto(db, remove)).status, "stale");
  assert.equal((await photos.removePhoto(db, { ...remove, expectedVersion: 5 })).status, "missing");
  assert.equal((await add(5, 5)).status, "created");
  assert.equal(state.assets.at(-1).photoSlot, 2);

  assert.equal(state.corrections.length, 5);
  assert.ok(state.corrections.every(({ entity }) => entity === "ELECTRODE"));
  assert.deepEqual(state.corrections[0].changedFields, ["assets"]);
  assert.doesNotMatch(JSON.stringify(state.corrections, (_k, v) => v ?? null), /bytes/);
});

test("a retry replays, other content conflicts, and a refusal keeps no receipt", async () => {
  reset();
  assert.equal((await add(1, 1)).status, "created");
  assert.equal((await add(1, 1)).status, "replayed");
  assert.equal((await add(1, 2, { upload: new Uint8Array([9]) })).status, "conflict");
  assert.equal(state.corrections.length, 1);

  assert.equal((await add(2, 1)).status, "stale");
  assert.equal((await add(2, 2, { owner: { ...OWNER, id: uuid(8) } })).status, "missing");
  assert.equal((await add(2, 2)).status, "created");
});

test("the shared cap is checked with the new photo included", async () => {
  reset();
  state.otherBytes = photos.MAX_PHOTO_TOTAL_BYTES - 9;
  assert.equal((await add(1, 1)).status, "quota_full");
  assert.deepEqual([state.version, state.assets, state.receipts, state.corrections], [1, [], [], []]);
  state.otherBytes -= 1;
  assert.equal((await add(1, 1)).status, "created");
});

const form = (metadata, file) => {
  const body = new FormData();
  body.set("metadata", JSON.stringify(metadata));
  if (file) body.set("file", new File([file], "x"));
  return new Request("http://test/api/experiment-assets", { method: "POST", body });
};

test("the upload route stores WebP and explains refusals", async () => {
  reset();
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  const metadata = { id: uuid(1), owner: OWNER, expectedVersion: 1 };

  assert.equal((await collection.POST(form(metadata, png))).status, 201);
  assert.equal(state.assets[0].mime, "WEBP");
  assert.equal((await collection.POST(form(metadata, png))).status, 200);

  assert.equal((await collection.POST(form({ ...metadata, id: uuid(2) }, png))).status, 409);
  assert.equal((await collection.POST(form({ ...metadata, extra: 1 }, png))).status, 422);
  assert.equal((await collection.POST(form(metadata, null))).status, 422);
  const pdf = await collection.POST(form(metadata, new TextEncoder().encode("%PDF-1.7")));
  assert.equal(pdf.status, 415);
  assert.ok((await pdf.json()).fieldErrors.file);
});

test("writes stop at the guard before the body, and demo hides every asset", async () => {
  const context = { params: Promise.resolve({ id: uuid(1) }) };
  globalThis.__photoTest.guard = { ok: false, response: new Response(null, { status: 401 }) };
  const post = form({}, null);
  const remove = new Request("http://test/", { method: "DELETE", body: "{}" });
  assert.equal((await collection.POST(post)).status, 401);
  assert.equal((await item.DELETE(remove, context)).status, 401);
  assert.deepEqual([post.bodyUsed, remove.bodyUsed], [false, false]);
  globalThis.__photoTest.guard = { ok: true };

  // The stub has no findUnique for assets, so a query would answer 500.
  globalThis.__photoTest.mode = "demo";
  assert.equal((await item.GET(new Request("http://test/"), context)).status, 404);
  globalThis.__photoTest.mode = "live";
});

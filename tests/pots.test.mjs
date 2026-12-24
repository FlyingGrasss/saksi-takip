import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Resolves "@/..." and extensionless siblings, and swaps the database module
// for a stub: no test in this file can open a connection.
const src = new URL("../src/", import.meta.url);
const stub = "export const prisma = globalThis.__potsTestPrisma;";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/db") {
      return { url: `data:text/javascript,${encodeURIComponent(stub)}`, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, src).href, context);
    }
    const isBareSibling = /^\.\/[\w-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const calls = [];
let summaryRows = [];
globalThis.__potsTestPrisma = {
  $queryRaw: async (strings) => {
    calls.push(strings.join("?"));
    return summaryRows;
  },
};

const pots = await import("../src/lib/experiment/pots.ts");
const weights = await import("../src/lib/experiment/weights.ts");
const { potUpdateSchema, weightCreateSchema } = await import("../src/lib/experiment/contracts.ts");
const forms = await import("../src/app/pots/[id]/forms.ts");
const photos = await import("../src/app/pots/[id]/photo.ts");
const { readImageSize } = await import("../src/app/pots/[id]/image-size.ts");

const decimal = (value) => ({
  toFixed: () => value,
  toString: () => assert.fail("toString can return exponent notation"),
});
const uuid = (digit) => `00000000-0000-4000-8000-00000000000${digit}`;

const entry = (digit, measuredAt, createdAt, extra = {}) => ({
  id: uuid(digit),
  potId: 1,
  grams: decimal(`${1000 + digit}`),
  measuredAt: new Date(measuredAt),
  createdAt: new Date(createdAt),
  updatedAt: new Date(createdAt),
  measuredBy: "Ada",
  note: null,
  version: 1,
  ...extra,
});

/** Small in-memory weight table that honours where, orderBy, skip and take. */
function weightTable(rows) {
  const log = [];
  const matches = (where) => (row) =>
    Object.entries(where).every(([key, value]) => row[key] === value);
  const select = ({ where, orderBy = [], skip = 0, take = Infinity }) =>
    rows
      .filter(matches(where))
      .sort((a, b) => {
        for (const rule of orderBy) {
          const [[key, direction]] = Object.entries(rule);
          if (+(a[key] > b[key]) - +(a[key] < b[key]) === 0) continue;
          return (a[key] > b[key] ? 1 : -1) * (direction === "desc" ? -1 : 1);
        }
        return 0;
      })
      .slice(skip, skip + take);
  const table = {
    log,
    corrections: [],
    $transaction: async (run) => run(table),
    experimentCorrection: { create: async ({ data }) => table.corrections.push(data) },
    weightEntry: {
      count: async ({ where }) => rows.filter(matches(where)).length,
      findMany: async (args) => select(args),
      findFirst: async (args) => select(args)[0] ?? null,
      updateMany: async (args) => {
        log.push(["update", args]);
        return { count: rows.filter(matches(args.where)).length };
      },
      deleteMany: async (args) => {
        log.push(["delete", args]);
        return { count: rows.filter(matches(args.where)).length };
      },
    },
  };
  return table;
}

test("the newest weight goes by measuredAt, then createdAt, then id", async () => {
  const day = (n) => `2026-12-0${n}T09:00:00.000Z`;
  const latestOf = async (rows) => (await weights.getWeightPage(weightTable(rows), 1, 1)).latest?.id;

  // A late-entered old weighing does not replace the current weight.
  assert.equal(await latestOf([entry(1, day(1), day(5)), entry(2, day(2), day(2))]), uuid(2));
  assert.equal(await latestOf([entry(3, day(2), day(3)), entry(1, day(2), day(4))]), uuid(1));
  assert.equal(await latestOf([entry(1, day(2), day(3)), entry(2, day(2), day(3))]), uuid(2));
  assert.equal(await latestOf([entry(1, day(2), day(3), { potId: 2 })]), undefined);
});

test("weight pages are bounded and keep the overall newest entry", async () => {
  const rows = Array.from({ length: 23 }, (_, index) =>
    entry(0, Date.UTC(2026, 10, index + 1), Date.UTC(2026, 10, index + 1), {
      id: `00000000-0000-4000-8000-0000000000${String(index + 1).padStart(2, "0")}`,
    }),
  );
  const last = await weights.getWeightPage(weightTable(rows), 1, 99);
  assert.deepEqual([last.page, last.pageCount, last.total, last.entries.length], [3, 3, 23, 3]);
  assert.equal(last.latest.id, rows[22].id);
  assert.equal(last.latest.grams, "1000");

  const empty = await weights.getWeightPage(weightTable([]), 1, 2);
  assert.deepEqual(empty, { latest: null, entries: [], page: 1, pageCount: 1, total: 0 });

  assert.equal(weights.parsePageParam("2"), 2);
  for (const value of [undefined, "0", "-1", "1.5", "x", ["2", "3"]]) {
    assert.equal(weights.parsePageParam(value), 1);
  }
});

test("weight changes need the right pot, weight and version", async () => {
  const table = weightTable([entry(1, 0, 0, { version: 3 })]);
  const input = { expectedVersion: 3, potId: 1, grams: "900", measuredAt: "", measuredBy: "Ada", note: null };
  const status = async (promise) => (await promise).status;

  assert.equal(await status(weights.updatePotWeight(table, 2, uuid(1), { ...input, potId: 2 })), "missing");
  assert.equal(await status(weights.updatePotWeight(table, 1, uuid(1), { ...input, potId: 2 })), "missing");
  assert.equal(await status(weights.updatePotWeight(table, 1, uuid(1), { ...input, expectedVersion: 2 })), "conflict");
  assert.equal(await status(weights.deletePotWeight(table, 2, uuid(1), 3)), "missing");
  assert.equal(await status(weights.deletePotWeight(table, 1, uuid(2), 3)), "missing");
  assert.equal(await status(weights.deletePotWeight(table, 1, uuid(1), 4)), "conflict");
  table.log.length = 0;

  assert.equal(await status(weights.updatePotWeight(table, 1, uuid(1), input)), "ok");
  assert.equal(await status(weights.deletePotWeight(table, 1, uuid(1), 3)), "ok");
  assert.deepEqual(table.log.map(([name, args]) => [name, args.where]), [
    ["update", { id: uuid(1), potId: 1, version: 3 }],
    ["delete", { id: uuid(1), potId: 1, version: 3 }],
  ]);
  assert.deepEqual(table.corrections.map(({ action, fromVersion }) => [action, fromVersion]), [
    ["UPDATE", 3],
    ["DELETE", 3],
  ]);
});

test("summaries map decimals and deficits, with missing apart from zero", async () => {
  const row = {
    id: 1, number: 12, name: null, moistureGroup: "LOW",
    targetWeightG: decimal("1500.1"), currentWeightG: decimal("1450.05"),
    lastWeighedAt: new Date("2026-12-23T06:00:00.000Z"),
  };
  summaryRows = [
    row,
    { ...row, id: 2, currentWeightG: decimal("1500.1") },
    { ...row, id: 3, currentWeightG: decimal("1600") },
    { ...row, id: 4, targetWeightG: null },
    { ...row, id: 5, currentWeightG: null, lastWeighedAt: null },
  ];
  const summaries = await pots.getPotSummaries();

  assert.deepEqual(summaries[0], {
    id: 1, number: 12, name: null, moistureGroup: "LOW",
    currentWeightG: "1450.05", targetWeightG: "1500.1",
    lastWeighedAt: "2026-12-23T06:00:00.000Z", waterDeficitMl: 50.05,
  });
  assert.deepEqual(summaries.map((pot) => pot.waterDeficitMl), [50.05, 0, 0, null, null]);
  assert.equal(summaries[4].currentWeightG, null);
  assert.equal(summaries[4].lastWeighedAt, null);

  assert.equal(calls.length, 1);
  assert.match(calls[0], /ORDER BY "measuredAt" DESC, "createdAt" DESC, "id" DESC\s+LIMIT 1/);
  assert.doesNotMatch(calls[0], /asset|bytes|startWeight/i);
});

function formData(values) {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.set(name, value);
  return form;
}

const pot = {
  id: 1, number: 7, name: "Fesleğen", moistureGroup: "MEDIUM",
  startWeightG: "1600.5", targetWeightG: "1500", targetMoistureMinPct: "40",
  targetMoistureMaxPct: "60.25", soilType: "Tınlı", electrodeSpacingMm: "25.5",
  electrodeBurialDepthMm: null, asset: null, version: 4, createdAt: "", updatedAt: "",
};

test("an unchanged pot form saves the same values", () => {
  const payload = forms.potFormToPayload(formData(forms.potFormValues(pot)), pot.version);
  assert.equal(payload.startWeightG, "1600,5");
  const parsed = potUpdateSchema.parse(JSON.parse(JSON.stringify(payload)));
  const { expectedVersion, removeAsset, ...fields } = parsed;
  assert.deepEqual([expectedVersion, removeAsset], [4, false]);
  for (const [key, value] of Object.entries(fields)) assert.equal(value, pot[key], key);
});

test("pot form: photo choices, blanks and Turkish field errors", () => {
  const values = forms.potFormValues(pot);
  const removed = formData({ ...values, removeAsset: "on" });
  assert.equal(forms.potFormToPayload(removed, 1).removeAsset, true);

  const blank = formData({ ...values, name: " ", moistureGroup: "", targetWeightG: "" });
  const saved = potUpdateSchema.parse(forms.potFormToPayload(blank, 1));
  assert.deepEqual([saved.name, saved.moistureGroup, saved.targetWeightG], [null, null, null]);

  for (const number of ["", "0", "1000", "1,5", "abc"]) {
    const payload = forms.potFormToPayload(formData({ ...values, number, startWeightG: "0" }), 1);
    const result = potUpdateSchema.safeParse(
      JSON.parse(JSON.stringify(payload)),
      pots.potParseOptions,
    );
    assert.deepEqual(pots.fieldErrors(result.error.issues), {
      number: "1 ile 999 arasında bir tam sayı girin.",
      startWeightG: "Değer sıfırdan büyük olmalı.",
    });
  }
});

test("weight form: Istanbul default time and round trip", () => {
  const now = new Date("2026-12-22T22:30:59.000Z");
  const empty = forms.weightFormValues(null, now);
  assert.deepEqual(empty, { grams: "", measuredAt: "2026-12-23T01:30", measuredBy: "", note: "" });

  const stored = { grams: "1450.5", measuredAt: "2026-01-02T06:00:00.000Z", measuredBy: "Ada", note: null };
  const payload = forms.weightFormToPayload(formData(forms.weightFormValues(stored, now)), 1);
  assert.deepEqual(payload, {
    potId: 1, grams: "1450,5", measuredAt: "2026-01-02T09:00", measuredBy: "Ada", note: "",
  });
  assert.deepEqual(weightCreateSchema.parse({ id: uuid(1), ...payload }), {
    id: uuid(1), potId: 1, ...stored,
  });
});

test("an untouched time keeps its seconds, a changed one does not", () => {
  const stored = { grams: "1", measuredAt: "2026-01-02T06:00:42.000Z", measuredBy: "Ada", note: null };
  const values = forms.weightFormValues(stored, new Date());
  const saved = (changes) =>
    weightCreateSchema.parse({
      id: uuid(1),
      ...forms.weightFormToPayload(formData({ ...values, ...changes }), 1, stored),
    }).measuredAt;
  assert.equal(values.measuredAt, "2026-01-02T09:00");
  assert.equal(saved({ note: "yeni not" }), stored.measuredAt);
  assert.equal(saved({ measuredAt: "2026-01-02T09:01" }), "2026-01-02T06:01:00.000Z");
});

test("an unconfirmed create repeats exactly or asks first", () => {
  const fields = { potId: 1, grams: "1450,5", measuredAt: "2026-01-02T09:00", measuredBy: "Ada", note: "" };
  const first = forms.planWeightCreate(null, fields, uuid(1));
  assert.deepEqual(first, { action: "send", payload: { id: uuid(1), ...fields } });
  // Same content keeps the first id even if a reopened dialog has a new one.
  assert.equal(forms.planWeightCreate(first.payload, { ...fields }, uuid(2)).payload, first.payload);
  for (const change of [{ grams: "1451" }, { note: "x" }, { measuredBy: "B" }, { measuredAt: "2026-01-02T09:01" }]) {
    assert.deepEqual(forms.planWeightCreate(first.payload, { ...fields, ...change }, uuid(2)), { action: "ask" });
  }
  assert.equal(forms.describeWeightPayload(first.payload), "1450,5 g, 02.01.2026 09:00");
  assert.deepEqual([0, 408, 500, 503, 504].map(forms.isAmbiguousStatus), Array(5).fill(true));
  assert.deepEqual([400, 401, 404, 409, 422].map(forms.isAmbiguousStatus), Array(5).fill(false));
});

test("weighing time may be at most five minutes ahead", () => {
  const ahead = (minutes) =>
    weightCreateSchema.safeParse({
      id: uuid(1),
      ...forms.weightFormToPayload(
        formData({
          ...forms.weightFormValues(null, new Date(Date.now() + minutes * 60_000)),
          grams: "1", measuredBy: "Ada",
        }),
        1,
      ),
    }).success;
  assert.equal(ahead(4), true);
  assert.equal(ahead(7), false);
});

test("photos are shrunk only when large, long or in another format", () => {
  const jpeg = { size: 1_000_000, type: "image/jpeg" };
  assert.equal(photos.shrinkTarget(jpeg, { width: 2000, height: 1500 }), null);
  assert.deepEqual(photos.shrinkTarget(jpeg, { width: 3000, height: 4000 }), { width: 1500, height: 2000 });
  assert.deepEqual(photos.shrinkTarget(jpeg, { width: 9000, height: 2 }), { width: 2000, height: 1 });
  const same = { width: 800, height: 600 };
  assert.deepEqual(photos.shrinkTarget({ ...jpeg, size: 3_500_001 }, same), same);
  assert.deepEqual(photos.shrinkTarget({ ...jpeg, type: "image/heic" }, same), same);
});

test("photo preparation encodes, falls back and releases the bitmap", async (t) => {
  let closed = 0;
  let sizes = [];
  const qualities = [];
  const canvas = {
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toBlob(done, type, quality) {
      qualities.push(quality);
      done(new Blob([new Uint8Array(sizes.shift())], { type }));
    },
  };
  globalThis.document = { createElement: () => canvas };
  globalThis.createImageBitmap = async (file, options) => {
    assert.equal(options.imageOrientation, "from-image");
    if (file.type === "image/heic") throw new Error("cannot decode");
    return { width: 4000, height: 3000, close: () => (closed += 1) };
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.createImageBitmap;
  });
  const photo = (size, type = "image/jpeg") => new File([new Uint8Array(size)], "a", { type });

  sizes = [3_600_000, 2_000_000];
  const shrunk = await photos.preparePhoto(photo(6_000_000));
  assert.deepEqual([shrunk.file.size, shrunk.file.type], [2_000_000, "image/jpeg"]);
  assert.deepEqual(qualities, [0.85, 0.7]);

  // Encoding never gets small enough: a sendable original is kept, a big one is not.
  sizes = [3_600_000, 3_600_000, 3_600_000, 3_600_000];
  const original = photo(1_000);
  assert.equal((await photos.preparePhoto(original)).file, original);
  assert.equal((await photos.preparePhoto(photo(4_000_001))).ok, false);
  assert.equal(closed, 3);

  const heic = await photos.preparePhoto(photo(1_000, "image/heic"));
  assert.match(heic.message, /JPEG, PNG veya WebP/);
});

const ascii = (text) => [...text].map((char) => char.charCodeAt(0));
const be16 = (n) => [n >> 8, n & 255];
const be32 = (n) => [...be16(n >>> 16), ...be16(n & 0xffff)];
const le24 = (n) => [n & 255, (n >> 8) & 255, n >> 16];
const segment = (marker, data) => [0xff, marker, ...be16(data.length + 2), ...data];
const frame = (marker, width, height) =>
  segment(marker, [8, ...be16(height), ...be16(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
/** EXIF block holding a small thumbnail with its own frame header. */
const exif = (padding = 0) =>
  segment(0xe1, [
    ...ascii("Exif"), 0, 0, 0xff, 0xd8, ...frame(0xc0, 160, 120), ...Array(padding).fill(0),
  ]);
const jpegBytes = (...parts) => [0xff, 0xd8, ...parts.flat()];
const pngBytes = (width, height) => [
  0x89, ...ascii("PNG"), 13, 10, 26, 10, ...be32(13), ...ascii("IHDR"),
  ...be32(width), ...be32(height), 8, 6, 0, 0, 0,
];
const webpBytes = (chunk, data) => [
  ...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), ...ascii(chunk), data.length, 0, 0, 0, ...data,
];
const headers = {
  exifJpeg: jpegBytes(exif(), segment(0xc4, [0, 1, 2, 3, 4, 5, 6]), frame(0xc0, 4032, 3024)),
  progressiveJpeg: jpegBytes(segment(0xe0, ascii("JFIF")), [0xff], frame(0xc2, 4032, 3024)),
  png: pngBytes(4032, 3024),
  // The 0x4000 bits are display scale, not size.
  lossyWebp: webpBytes("VP8 ", [0, 0, 0, 0x9d, 1, 0x2a, 0xc0, 0x4f, 0xd0, 0x4b]),
  losslessWebp: webpBytes("VP8L", [0x2f, ...be32(4031 + 3023 * 0x4000).reverse()]),
  extendedWebp: webpBytes("VP8X", [0, 0, 0, 0, ...le24(4031), ...le24(3023)]),
};

test("image size is read from JPEG, PNG and WebP headers", () => {
  for (const [name, bytes] of Object.entries(headers)) {
    assert.deepEqual(readImageSize(Uint8Array.from(bytes)), { width: 4032, height: 3024 }, name);
  }
  const wide = webpBytes("VP8X", [0, 0, 0, 0, ...le24(69_999), ...le24(0)]);
  assert.deepEqual(readImageSize(Uint8Array.from(wide)), { width: 70_000, height: 1 });

  // A view into a larger buffer must not read from the start of that buffer.
  const padded = Uint8Array.from([1, 2, 3, ...headers.png]);
  assert.deepEqual(readImageSize(padded.subarray(3)), { width: 4032, height: 3024 });
});

test("truncated, damaged and unknown headers give no size", () => {
  const sizeEnd = { exifJpeg: -10, progressiveJpeg: -10, png: 24, lossyWebp: 30, losslessWebp: 25, extendedWebp: 30 };
  for (const [name, bytes] of Object.entries(headers)) {
    const end = sizeEnd[name] < 0 ? bytes.length + sizeEnd[name] : sizeEnd[name];
    assert.notEqual(readImageSize(Uint8Array.from(bytes.slice(0, end))), null, name);
    for (let length = 0; length < end; length += 1) {
      assert.equal(readImageSize(Uint8Array.from(bytes.slice(0, length))), null, `${name} ${length}`);
    }
  }
  const garbage = [
    Array(64).fill(0),
    Array(64).fill(0xff),
    ascii("not an image, only some text that is long enough"),
    jpegBytes([0xff, 0xe1, 0, 0], frame(0xc0, 10, 10)),
    jpegBytes(segment(0xda, [1, 2, 3]), frame(0xc0, 10, 10)),
    jpegBytes([0x12, 0x34], frame(0xc0, 10, 10)),
    jpegBytes(frame(0xc0, 10, 0)),
    pngBytes(0, 10),
    webpBytes("ALPH", Array(20).fill(1)),
    webpBytes("VP8 ", Array(20).fill(1)),
    webpBytes("VP8L", Array(20).fill(1)),
  ];
  garbage.forEach((bytes, index) => {
    assert.equal(readImageSize(Uint8Array.from(bytes)), null, `garbage ${index}`);
  });
});

test("oversized photos are refused before they are decoded", async (t) => {
  let decoded = 0;
  globalThis.createImageBitmap = async () => {
    decoded += 1;
    return { width: 1000, height: 1000, close() {} };
  };
  t.after(() => delete globalThis.createImageBitmap);
  const prepare = (bytes, size = bytes.length) => {
    const file = new File([Uint8Array.from(bytes)], "a", { type: "image/jpeg" });
    Object.defineProperty(file, "size", { value: size });
    return photos.preparePhoto(file);
  };

  const refused = async (promise, message) => {
    const result = await promise;
    assert.equal(result.ok, false);
    assert.match(result.message, message);
  };
  await refused(prepare([0], 30_000_001), /En fazla 30 MB/);
  await refused(prepare(pngBytes(10_000, 6_001)), /En fazla 60 megapiksel/);
  // Several full metadata blocks before the size.
  const metadata = Array.from({ length: 8 }, () => exif(65_000)).flat();
  await refused(prepare(jpegBytes(metadata, frame(0xc0, 12_000, 9_000))), /60 megapiksel/);
  assert.equal(decoded, 0);

  const accepted = [
    pngBytes(10_000, 6_000),
    jpegBytes(exif(), frame(0xc0, 4032, 3024)),
    jpegBytes(exif(), frame(0xc0, 8160, 6144)),
    // Unknown header: left to the decoder.
    [1, 2, 3],
  ];
  for (const bytes of accepted) assert.equal((await prepare(bytes)).ok, true);
  assert.equal(decoded, accepted.length);
  // Exactly at the byte limit it is decoded; without a canvas it then cannot shrink.
  await refused(prepare([0], 30_000_000), /küçültülemedi/);
  assert.equal(decoded, accepted.length + 1);
});

test("error codes never carry message text", () => {
  assert.equal(pots.safeErrorCode(Object.assign(new Error("secret"), { code: "P2003" })), "P2003");
  assert.equal(pots.safeErrorCode(Object.assign(new Error("secret"), { code: "a secret" })), "Error");
  assert.equal(pots.safeErrorCode("secret"), "unknown");
});

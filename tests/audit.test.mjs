import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Same resolver as pots.test.mjs: no test in this file can open a connection.
const src = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/lib/db") {
      return { url: "data:text/javascript,export const prisma = null;", shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, src).href, context);
    }
    const isBareSibling = /^\.\/[\w-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const audit = await import("../src/lib/experiment/audit.ts");
const write = await import("../src/lib/experiment/write.ts");
const calendar = await import("../src/lib/experiment/calendar.ts");

const ID = "00000000-0000-4000-8000-000000000001";
const decimal = (value) => ({ toFixed: () => value });

const weight = {
  id: ID,
  potId: 3,
  grams: decimal("1450.5"),
  measuredAt: new Date("2026-12-01T09:00:00.000Z"),
  measuredBy: "Gizli Kisi",
  note: "Gizli not",
  version: 4,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
const sameInput = {
  expectedVersion: 4,
  potId: 3,
  grams: "1450.5",
  measuredAt: "2026-12-01T09:00:00.000Z",
  measuredBy: "Gizli Kisi",
  note: "Gizli not",
};

/** Transaction with one weigh-in; `count` is what the conditional write reports. */
function fakeDb({ row = weight, count = 1, auditError = null } = {}) {
  const log = [];
  const read = async ({ where }) => (row && where.version === row.version ? row : null);
  const change = (name) => async () => {
    log.push(name);
    return { count };
  };
  const db = {
    log,
    corrections: [],
    $transaction: async (run) => run(db),
    weightEntry: { findFirst: read, updateMany: change("update"), deleteMany: change("delete") },
    experimentCorrection: {
      create: async ({ data }) => {
        if (auditError) throw auditError;
        db.corrections.push(data);
      },
    },
  };
  return db;
}

test("an edit stores values and only marks private text as changed", async () => {
  const db = fakeDb();
  const input = { ...sameInput, grams: "1400", measuredBy: "Baska Kisi", note: null };
  assert.equal((await write.updateWeightEntry(db, 3, ID, input)).status, "ok");

  const [row] = db.corrections;
  assert.deepEqual(row.changedFields, ["grams", "measuredBy", "note"]);
  assert.deepEqual([row.action, row.entityId, row.fromVersion, row.toVersion], ["UPDATE", ID, 4, 5]);
  assert.deepEqual(row.before, {
    potId: 3,
    grams: "1450.5",
    measuredAt: "2026-12-01T09:00:00.000Z",
  });
  assert.equal(row.after.grams, "1400");
  assert.doesNotMatch(JSON.stringify(row), /Gizli|Baska/);
});

test("a delete keeps the lost values, without the private text", async () => {
  const db = fakeDb();
  assert.equal((await write.deleteWeightEntry(db, 3, ID, 4)).status, "ok");
  const [row] = db.corrections;
  assert.deepEqual([row.action, row.toVersion, "after" in row], ["DELETE", null, false]);
  assert.ok(row.changedFields.includes("note"));
  assert.doesNotMatch(JSON.stringify(row), /Gizli/);
});

test("no-op saves, stale versions and lost races leave no history", async () => {
  const same = fakeDb();
  assert.equal((await write.updateWeightEntry(same, 3, ID, sameInput)).status, "ok");
  assert.deepEqual([same.log, same.corrections], [[], []]);

  const stale = fakeDb();
  const old = { ...sameInput, expectedVersion: 3, grams: "1" };
  assert.equal((await write.updateWeightEntry(stale, 3, ID, old)).status, "conflict");
  assert.equal((await write.deleteWeightEntry(stale, 3, ID, 3)).status, "conflict");
  assert.deepEqual([stale.log, stale.corrections], [[], []]);

  const lost = fakeDb({ count: 0 });
  assert.equal(
    (await write.updateWeightEntry(lost, 3, ID, { ...sameInput, grams: "1" })).status,
    "conflict",
  );
  assert.equal(lost.corrections.length, 0);
});

test("a failed history write reaches the transaction", async () => {
  const auditError = Object.assign(new Error("audit"), { code: "P2002" });
  const db = fakeDb({ auditError });
  await assert.rejects(write.updateWeightEntry(db, 3, ID, { ...sameInput, grams: "1" }), auditError);
  await assert.rejects(write.deleteWeightEntry(db, 3, ID, 4), auditError);

  // For a pot, P2002 from the history must not read as "number taken".
  db.pot = {
    findFirst: async () => ({ id: 1, number: 1, asset: null, version: 1 }),
    updateMany: async () => ({ count: 1 }),
  };
  await assert.rejects(write.updatePot(db, 1, { expectedVersion: 1, number: 2 }), auditError);
  db.pot.updateMany = async () => {
    throw auditError;
  };
  assert.equal(
    (await write.updatePot(db, 1, { expectedVersion: 1, number: 2 })).status,
    "number_taken",
  );
});

test("snapshots pick known keys only, so bytes and extra columns stay out", () => {
  const snapshot = audit.correctionSnapshot("LAB_RESULT", {
    potId: null,
    laboratoryName: "Gizli Lab",
    secret: "x",
    asset: { id: ID, mime: "PDF", bytes: new Uint8Array(4) },
    parameters: [
      { labResultId: ID, key: "ph", numericValue: decimal("6.50"), unit: "pH", method: "Saturasyon" },
    ],
  });
  assert.deepEqual(snapshot, {
    potId: null,
    asset: { id: ID, mime: "PDF" },
    parameters: [
      { key: "ph", numericValue: "6.5", unit: "pH" },
    ],
  });
  // A field nobody registered still counts as a change instead of a lost save.
  assert.deepEqual(audit.changedFields("ELECTRODE", { extra: 1 }, { extra: 2 }), ["extra"]);
  assert.deepEqual(audit.changedFields("ELECTRODE", { version: 1 }, { version: 2 }), []);
});

test("history rows read as plain Turkish", () => {
  const parameter = (key, numericValue) => ({
    key, customLabel: null, numericValue, textValue: null, unit: null, method: "Olsen",
  });
  const base = { id: 7n, entityId: ID, changedAt: new Date("2026-12-01T09:00:00.000Z") };

  const lab = audit.toCorrectionDto({
    ...base,
    entity: "LAB_RESULT",
    action: "UPDATE",
    changedFields: ["laboratoryName", "parameters", "asset"],
    // jsonb returns the keys of an object in its own order.
    before: {
      potId: 2,
      asset: { id: "a", mime: "PDF" },
      parameters: [Object.fromEntries(Object.entries(parameter("ec", "1")).reverse()), parameter("ph", "6.5")],
    },
    after: { potId: 2, asset: { id: "b", mime: "PDF" }, parameters: [parameter("ec", "1"), parameter("ph", "7")] },
  });
  assert.equal(lab.title, "Laboratuvar sonucu · Kanal 2");
  assert.deepEqual(lab.changes, [
    { label: "Laboratuvar adı", before: null, after: null },
    { label: "pH", before: "6,5", after: "7" },
    { label: "PDF raporu", before: "PDF", after: "Yeni PDF" },
  ]);

  const deleted = audit.toCorrectionDto({
    ...base,
    entity: "WEIGHT_ENTRY",
    action: "DELETE",
    changedFields: ["grams", "note"],
    before: { potId: 3, grams: "1450.5" },
    after: null,
  });
  assert.deepEqual(deleted.changes, [
    { label: "Ağırlık", before: "1450,5 g", after: null },
    { label: "Not", before: null, after: null },
  ]);
});

const SECRET = "GizliMetin";
const CUSTOM = `custom:${ID}`;
const labParameter = (key, numericValue, text = {}) => ({
  key, customLabel: null, numericValue, textValue: null, unit: null, method: "m", ...text,
});

/** Per entity: a full row, its typed texts, and one visible number or date edit. */
const RECORDS = {
  POT: [{ number: 2, moistureGroup: "LOW", startWeightG: "900", asset: null }, ["name", "soilType"], { number: 3 }, "Saksı profili · Kanal 4"],
  WEIGHT_ENTRY: [{ potId: 4, grams: "900" }, ["measuredBy", "note"], { grams: "901" }, "Tartım · Kanal 4"],
  WATERING: [{ potId: 4, actualMl: "100" }, ["wateredBy", "note"], { actualMl: "120" }, "Sulama · Kanal 4"],
  PUMP_CALIBRATION: [{ seconds: "10", milliliters: "100" }, ["measuredBy", "note"], { seconds: "11" }, "Pompa denemesi"],
  SETTINGS: [{ plannedSampleSeconds: 5 }, ["plannedDeviceId"], { plannedSampleSeconds: 10 }, "Deney ayarları"],
  CALIBRATION_TRIAL: [
    { kind: "FILTER_CONTROL", filterBefore: "5", filterAfter: "2" },
    ["seriesLabel", "filterMetric", "filterUnit", "measuredBy", "note"],
    { filterAfter: "3" },
    "Kalibrasyon denemesi · Filtre kontrolü",
  ],
  ELECTRODE: [
    { potId: 4, position: "A", lengthMm: "10", assets: [] },
    ["material", "oxidationNote"],
    { lengthMm: "11" },
    "Elektrot · Kanal 4 · A",
  ],
  JOURNAL_ENTRY: [
    { kind: "PROBLEM", occurredAt: new Date(0), assets: [] },
    ["recordedBy", "body"],
    { occurredAt: new Date(9e9) },
    "Günlük kaydı · Sorun",
  ],
  JOURNAL_TASK: [
    { day: new Date(0), completedAt: null },
    ["title", "addedBy", "completedBy"],
    { day: new Date(9e9) },
    "Günlük görevi",
  ],
  LAB_RESULT: [
    {
      potId: 4,
      analysisDate: new Date(0),
      asset: null,
      parameters: [
        labParameter(CUSTOM, "5", { customLabel: `${SECRET} 1` }),
        labParameter("ec", "1", { unit: `${SECRET} 1` }),
        labParameter("ph", "6.5", { unit: "pH", method: `${SECRET} 1` }),
        labParameter("texture_class", null, { textValue: `${SECRET} 1` }),
      ],
    },
    ["laboratoryName"],
    {
      parameters: [
        labParameter(CUSTOM, "5", { customLabel: `${SECRET} 2` }),
        labParameter("ec", "1", { unit: `${SECRET} 2` }),
        labParameter("ph", "7", { unit: "pH", method: `${SECRET} 2` }),
        labParameter("texture_class", null, { textValue: `${SECRET} 2` }),
      ],
    },
    "Laboratuvar sonucu · Kanal 4",
  ],
};

test("typed text of an edited or deleted record appears nowhere", async () => {
  assert.deepEqual(Object.keys(RECORDS).sort(), Object.keys(audit.CORRECTION_ENTITY_LABELS).sort());

  for (const [entity, [values, texts, edit, title]] of Object.entries(RECORDS)) {
    const text = (suffix) => Object.fromEntries(texts.map((key) => [key, `${SECRET} ${suffix}`]));
    const before = { ...values, ...text(1) };
    const after = { ...edit, ...text(2) };
    const render = (row) =>
      audit.toCorrectionDto({ id: 1n, entityId: "4", changedAt: new Date(0), after: null, ...row });

    for (const next of [after, null]) {
      const stored = [];
      const tx = { experimentCorrection: { create: async ({ data }) => stored.push(data) } };
      await audit.appendCorrection(tx, { entity, entityId: 4, fromVersion: 1, before, after: next });
      const [row] = stored;
      assert.doesNotMatch(JSON.stringify(row), new RegExp(SECRET), entity);
      for (const key of texts) assert.ok(row.changedFields.includes(key), `${entity}.${key}`);

      // An old row still holds every text and has no marks inside its parameters.
      const legacy = JSON.parse(
        JSON.stringify({ ...row, before, after: next && { ...before, ...next } }),
      );
      const shown = render(row);
      assert.deepEqual(render(legacy), shown, entity);
      assert.doesNotMatch(JSON.stringify(shown), new RegExp(`${SECRET}|custom:|Diğer bilgi`), entity);
      assert.equal(shown.title, title);
      assert.equal(shown.changes.filter(({ before }) => before === null).length >= texts.length, true);
      if (next) assert.ok(shown.changes.some(({ before, after }) => before && after), entity);
    }
  }
});

test("a readable custom key is not stored, but still matches", () => {
  const row = (value) => ({ parameters: [labParameter("custom:gizli_kisi", value)] });
  const [was] = audit.correctionSnapshot("LAB_RESULT", row("1")).parameters;
  const [is] = audit.correctionSnapshot("LAB_RESULT", row("2"), row("1")).parameters;
  assert.equal(was.key, is.key);
  assert.doesNotMatch(was.key, /gizli/);
});

test("a lab edit names the parameter and what changed, without the text", async () => {
  const [before, , edit] = RECORDS.LAB_RESULT;
  const stored = [];
  const tx = { experimentCorrection: { create: async ({ data }) => stored.push(data) } };
  const input = { entity: "LAB_RESULT", entityId: ID, fromVersion: 1, before };
  await audit.appendCorrection(tx, { ...input, after: edit });
  await audit.appendCorrection(tx, { ...input, after: null });
  const [edited, deleted] = stored.map((row) =>
    audit.toCorrectionDto({ id: 1n, changedAt: new Date(0), after: null, ...row }),
  );
  const lines = ({ changes }) =>
    changes.map(({ label, before, after }) => [label, before, after].join("|")).sort();
  assert.deepEqual(lines(edited), [
    "Bünye sınıfı (metin değeri)||",
    "Tuz (elektriksel iletkenlik, EC) (birim)||",
    "pH (yöntem)||",
    "pH|6,5 pH|7 pH",
    "Özel parametre (ad)||",
  ]);
  for (const line of [
    "Bünye sınıfı|Metin değeri|",
    "Tuz (elektriksel iletkenlik, EC)|1 özel birim|",
    "pH|6,5 pH|",
    "Özel parametre|5|",
  ]) {
    assert.ok(lines(deleted).includes(line), line);
  }
});

test("Istanbul days and weeks are half-open", () => {
  assert.equal(calendar.istanbulDay(new Date("2026-12-24T20:59:59.999Z")), "2026-12-24");
  assert.equal(calendar.istanbulDay(new Date("2026-12-24T21:00:00.000Z")), "2026-12-25");
  const day = calendar.dayBounds("2026-12-24");
  assert.equal(day.start.toISOString(), "2026-12-23T21:00:00.000Z");
  assert.equal(day.end.toISOString(), "2026-12-24T21:00:00.000Z");

  for (const inside of ["2026-12-28", "2027-01-01", "2027-01-03"]) {
    const week = calendar.weekBounds(inside);
    assert.deepEqual([week.firstDay, week.lastDay], ["2026-12-28", "2027-01-03"]);
    assert.equal(week.end.toISOString(), "2027-01-03T21:00:00.000Z");
  }
  assert.equal(calendar.dayBounds("2026-02-30"), null);
  assert.equal(calendar.weekBounds("x"), null);
});

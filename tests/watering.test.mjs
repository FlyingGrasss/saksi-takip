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

const flow = await import("../src/lib/watering/flow.ts");
const contracts = await import("../src/lib/watering/contracts.ts");
const waterings = await import("../src/lib/watering/waterings.ts");
const calibrations = await import("../src/lib/watering/calibrations.ts");
const forms = await import("../src/app/watering/forms.ts");
const { resolvePumpEstimate } = await import("../src/lib/settings/pump-estimate.ts");

const ID = "00000000-0000-4000-8000-000000000001";
const NEW_ID = "00000000-0000-4000-8000-000000000002";
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
const formData = (values) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, String(value));
  return form;
};

const watering = {
  potId: 1,
  wateredAt: "2026-12-01T10:30",
  actualMl: "250,5",
  pumpSeconds: "",
  beforeWeightG: "",
  afterWeightG: "",
  beforeMoisturePct: "",
  afterMoisturePct: "",
  wateredBy: "Ada",
  note: "",
};
const trial = {
  measuredAt: "2026-12-01T10:30",
  seconds: "10",
  milliliters: "200",
  measuredBy: "Ada",
  note: "",
};
const parseWatering = (extra) =>
  contracts.wateringCreateSchema.safeParse({ id: ID, ...watering, ...extra });
const parseTrial = (extra) =>
  contracts.calibrationCreateSchema.safeParse({ id: ID, ...trial, ...extra });

test("flow uses the newest five trials with the sample deviation", () => {
  const trials = [10, 12, 14, 16, 18, 999].map((ml) => ({ seconds: "1", milliliters: String(ml) }));
  const stats = flow.flowStats(trials);
  assert.equal(stats.n, 5);
  near(stats.mean, 14);
  near(stats.sd, Math.sqrt(10));
  near(stats.cvPct, (Math.sqrt(10) / 14) * 100);
  assert.equal(stats.rough, false);
});

test("flow needs a trial, and is rough below three", () => {
  assert.equal(flow.flowStats([]), null);
  const one = flow.flowStats([{ seconds: "4", milliliters: "100" }]);
  assert.deepEqual(one, { n: 1, mean: 25, sd: null, cvPct: null, rough: true });
  const same = { seconds: "4", milliliters: "100" };
  assert.deepEqual(flow.flowStats([same, same]), { n: 2, mean: 25, sd: 0, cvPct: 0, rough: true });
  assert.equal(flow.flowStats([same, same, same]).rough, false);
});

test("run time is missing water over flow, never a guess", () => {
  assert.equal(flow.pumpSecondsFor(250, 25), 10);
  assert.equal(flow.pumpSecondsFor(0, 25), 0);
  for (const [deficit, rate] of [[null, 25], [250, null], [250, 0], [250, Number.NaN]]) {
    assert.equal(flow.pumpSecondsFor(deficit, rate), null);
  }
  assert.deepEqual([null, 0, 0.01].map(flow.waterNeed), ["unknown", "enough", "needed"]);
  assert.deepEqual([2.54, 42.4, 60, 119.6, 72].map(forms.formatDuration), [
    "2,5 sn",
    "42 sn",
    "1 dk",
    "2 dk",
    "1 dk 12 sn",
  ]);
});

test("a manual flow replaces the trials, and a failed read is never replaced", () => {
  const manual = { ok: true, data: { pumpFlowOverrideMlPerSecond: "12.5" } };
  const unset = { ok: true, data: { pumpFlowOverrideMlPerSecond: null } };
  const trials = { ok: true, data: flow.flowStats([{ seconds: "4", milliliters: "100" }]) };
  const failed = { ok: false };
  const byHand = { ok: true, data: { source: "manual", mlPerSecond: 12.5, rough: false } };
  assert.deepEqual(resolvePumpEstimate(manual, trials), byHand);
  assert.deepEqual(resolvePumpEstimate(manual, failed), byHand);
  assert.deepEqual(resolvePumpEstimate(unset, trials), {
    ok: true,
    data: { source: "trials", mlPerSecond: 25, rough: true },
  });
  assert.deepEqual(resolvePumpEstimate(unset, { ok: true, data: null }), { ok: true, data: null });
  assert.deepEqual(resolvePumpEstimate(unset, failed), failed);
  assert.deepEqual(resolvePumpEstimate(failed, trials), failed);
});

test("the weight check compares without rounding noise", () => {
  assert.deepEqual(flow.weightCheck("1000.10", "1250.30", "250"), { gainG: 250.2, minusActualMl: 0.2 });
  assert.deepEqual(flow.weightCheck("1000", "990", null), { gainG: -10, minusActualMl: null });
  assert.equal(flow.weightCheck(null, "990", "10"), null);
  assert.match(forms.typedWeightCheck("1000", "1250,5", "250"), /\+250,5 g .* 250 mL .* \+0,5$/);
  assert.equal(forms.typedWeightCheck("1000", "abc", "250"), null);
});

test("watering limits match the database checks", () => {
  const parsed = parseWatering({});
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.wateredAt, "2026-12-01T07:30:00.000Z");
  assert.equal(parsed.data.actualMl, "250.5");
  assert.equal(parsed.data.pumpSeconds, null);
  assert.equal(parsed.data.note, null);

  const accepted = {
    actualMl: ["0,01", "9999999,99"],
    pumpSeconds: ["0,01", "999999,99"],
    beforeWeightG: ["0,01", "9999999,99"],
    afterWeightG: ["0,01", "9999999,99"],
    beforeMoisturePct: ["0", "100"],
    afterMoisturePct: ["0", "100"],
    wateredBy: ["a".repeat(80)],
    note: ["a".repeat(500)],
  };
  const rejected = {
    potId: [0, 7, 1.5, null],
    wateredAt: ["", "2026-02-30T10:00", "2099-01-01T10:00"],
    actualMl: ["", "0", "-1", "NaN", "10000000", "1,234"],
    pumpSeconds: ["0", "-1", "NaN", "1000000"],
    beforeWeightG: ["0", "-1", "NaN", "10000000"],
    afterWeightG: ["0", "-1", "NaN", "10000000"],
    beforeMoisturePct: ["-1", "100,01", "NaN"],
    afterMoisturePct: ["-1", "100,01", "NaN"],
    wateredBy: ["", "   ", "a".repeat(81), "A\0da"],
    note: ["a".repeat(501), "a\0b"],
  };
  for (const [key, values] of Object.entries(accepted)) {
    for (const value of values) assert.equal(parseWatering({ [key]: value }).success, true, key);
  }
  for (const [key, values] of Object.entries(rejected)) {
    for (const value of values) {
      const result = parseWatering({ [key]: value });
      assert.equal(result.success, false, `${key}: ${value}`);
      assert.equal(result.error.issues[0].path[0], key);
    }
  }
  assert.equal(parseWatering({ startPump: true }).success, false);
});

test("calibration limits match the database checks", () => {
  assert.equal(parseTrial({ seconds: "999999,99", milliliters: "9999999,99" }).success, true);
  const rejected = {
    seconds: ["", "0", "-1", "NaN", "1000000"],
    milliliters: ["", "0", "-1", "NaN", "10000000"],
    measuredBy: ["", "a".repeat(81), "A\0da"],
    note: ["a".repeat(501), "a\0b"],
    measuredAt: ["", "2099-01-01T10:00"],
  };
  for (const [key, values] of Object.entries(rejected)) {
    for (const value of values) assert.equal(parseTrial({ [key]: value }).success, false, key);
  }
});

test("form conversion keeps stored values, seconds and blanks", () => {
  const stored = {
    id: ID,
    potId: 3,
    wateredAt: "2026-12-01T07:30:45.000Z",
    actualMl: "250.5",
    pumpSeconds: null,
    beforeWeightG: null,
    afterWeightG: "1500",
    beforeMoisturePct: "0",
    afterMoisturePct: null,
    wateredBy: "Ada",
    note: null,
    version: 2,
  };
  const values = forms.wateringFormValues(stored, new Date());
  assert.equal(values.wateredAt, "2026-12-01T10:30");
  assert.equal(values.actualMl, "250,5");

  const fields = forms.wateringFormToFields(formData(values), stored);
  const parsed = contracts.wateringUpdateSchema.parse({ expectedVersion: 2, ...fields });
  assert.deepEqual({ ...parsed, id: ID, version: 2 }, { expectedVersion: 2, ...stored });

  const moved = forms.wateringFormToFields(formData({ ...values, wateredAt: "2026-12-01T10:31" }), stored);
  assert.equal(moved.wateredAt, "2026-12-01T10:31");
  assert.ok(Number.isNaN(forms.wateringFormToFields(formData({ potId: "" })).potId));
});

test("only a new record gets the weigh-in suggestion", () => {
  const now = new Date("2026-12-02T09:00:00.000Z");
  const suggestion = { grams: "1450.5", measuredAt: "2026-12-01T07:00:00.000Z" };
  const fresh = forms.wateringFormValues(null, now, { id: 2, label: "2. Saksı", suggestion });
  assert.deepEqual([fresh.potId, fresh.beforeWeightG, fresh.afterWeightG], [2, "1450,5", ""]);
  const without = forms.wateringFormValues(null, now, { id: 2, label: "2. Saksı", suggestion: null });
  assert.equal(without.beforeWeightG, "");
});

test("a retry repeats the same content and asks about other content", () => {
  const first = forms.planCreate(null, watering, ID);
  assert.deepEqual(first, { action: "send", payload: { ...watering, id: ID } });

  const again = forms.planCreate(first.payload, { ...watering }, NEW_ID);
  assert.equal(again.payload, first.payload);
  assert.deepEqual(forms.planCreate(first.payload, { ...watering, actualMl: "300" }, NEW_ID), {
    action: "ask",
  });
  const noPot = { ...watering, potId: Number.NaN };
  assert.equal(forms.planCreate({ ...noPot, id: ID }, { ...noPot }, NEW_ID).action, "send");
  assert.equal(forms.planCreate({ ...trial, id: ID }, { ...trial, seconds: "11" }, NEW_ID).action, "ask");
});

test("changes need the right version and tell a conflict from a missing row", async () => {
  const table = (row) => ({
    updateMany: async ({ where }) => ({ count: row && where.id === row.id && where.version === row.version ? 1 : 0 }),
    deleteMany: async ({ where }) => ({ count: row && where.id === row.id && where.version === row.version ? 1 : 0 }),
    findUnique: async ({ where }) => (row?.id === where.id ? { id: row.id } : null),
    findFirst: async ({ where }) => (where.id === row.id && where.version === row.version ? row : null),
  });
  const corrections = [];
  const db = {
    $transaction: async (run) => run(db),
    experimentCorrection: { create: async ({ data }) => corrections.push(data) },
    watering: table({ id: ID, version: 2 }),
    pumpCalibration: table({ id: ID, version: 2 }),
  };
  for (const [update, remove] of [
    [waterings.updateWatering, waterings.deleteWatering],
    [calibrations.updateCalibration, calibrations.deleteCalibration],
  ]) {
    corrections.length = 0;
    assert.equal((await update(db, ID, { expectedVersion: 2 })).status, "ok");
    assert.equal(corrections.length, 0);
    assert.equal((await update(db, ID, { expectedVersion: 2, note: "x" })).status, "ok");
    assert.equal((await update(db, ID, { expectedVersion: 1 })).status, "conflict");
    assert.equal((await remove(db, ID, 2)).status, "ok");
    assert.equal((await remove(db, ID, 1)).status, "conflict");
    assert.equal((await remove(db, NEW_ID, 2)).status, "missing");
    assert.deepEqual(corrections.map(({ action }) => action), ["UPDATE", "DELETE"]);
  }
});

test("creates use their own receipt kind and run once", async () => {
  const receipts = new Map();
  const created = [];
  const tx = {
    experimentCreateReceipt: {
      createMany: async ({ data: [receipt] }) => {
        if (receipts.has(receipt.id)) return { count: 0 };
        receipts.set(receipt.id, receipt);
        return { count: 1 };
      },
      findUnique: async ({ where }) => receipts.get(where.id) ?? null,
    },
    watering: { create: async ({ data }) => created.push(data) },
    pumpCalibration: { create: async ({ data }) => created.push(data) },
  };
  const db = { $transaction: async (run) => run(tx) };
  const input = parseWatering({}).data;

  assert.equal((await waterings.createWatering(db, input)).status, "created");
  assert.equal((await waterings.createWatering(db, input)).status, "replayed");
  assert.equal((await waterings.createWatering(db, { ...input, actualMl: "1" })).status, "conflict");
  assert.equal((await calibrations.createCalibration(db, parseTrial({}).data)).status, "conflict");
  assert.equal((await calibrations.createCalibration(db, parseTrial({ id: NEW_ID }).data)).status, "created");
  assert.deepEqual([...receipts.values()].map(({ kind }) => kind), ["WATERING", "PUMP_CALIBRATION"]);
  assert.equal(created.length, 2);
});

test("daily rows group by day and links keep the other pages", () => {
  const row = (day, potId) => ({ day, potId, totalMl: "10", count: 1 });
  const days = waterings.groupByDay([row("2026-12-02", 1), row("2026-12-02", 3), row("2026-12-01", 1)]);
  assert.deepEqual(days.map(({ day, pots }) => [day, pots.map(({ potId }) => potId)]), [
    ["2026-12-02", [1, 3]],
    ["2026-12-01", [1]],
  ]);
  assert.equal(forms.formatCalendarDay("2026-12-02"), "2 Aralık 2026");
  assert.equal(forms.wateringHref({ pot: null, page: 1, dayPage: 1, trialPage: 1 }), "/watering");
  assert.equal(
    forms.wateringHref({ pot: 2, page: 3, dayPage: 1, trialPage: 4 }),
    "/watering?saksi=2&sayfa=3&deneme=4",
  );
});

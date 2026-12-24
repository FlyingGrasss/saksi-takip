import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Same resolver as watering.test.mjs: no test in this file can open a connection.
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

const contracts = await import("../src/lib/calibration/contracts.ts");
const stats = await import("../src/lib/calibration/stats.ts");
const trials = await import("../src/lib/calibration/trials.ts");
const forms = await import("../src/app/calibration/forms.ts");

const ID = "00000000-0000-4000-8000-000000000001";
const NEW_ID = "00000000-0000-4000-8000-000000000002";
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

const common = { seriesLabel: "Seri 1", measuredAt: "2026-12-01T10:30", measuredBy: "Ada", note: "" };
const VALUES = {
  SOIL_MOISTURE: { dryAdcCount: "2900", wetAdcCount: "1300" },
  SOIL_WATER_HOLDING: { drainedWetSoilG: "145,5" },
  FILTER_CONTROL: { filterMetric: "Bulanıklık", filterUnit: "NTU", filterBefore: "0,3", filterAfter: "0,1" },
  ADS1115_MULTIMETER: { adsChannel: 2, adsMv: "500,1", multimeterMv: "502" },
};
const parse = (kind, extra = {}) =>
  contracts.trialCreateSchema.safeParse({ id: ID, kind, ...common, ...VALUES[kind], ...extra });
const errorPaths = (result) => result.error.issues.map((issue) => issue.path.join("."));

const decimal = (value) => ({ toFixed: () => value });
const EMPTY = {
  dryAdcCount: null, wetAdcCount: null, drainedWetSoilG: null, filterMetric: null, filterUnit: null,
  filterBefore: null, filterAfter: null, adsChannel: null, adsMv: null, multimeterMv: null,
};
const row = (kind, values, extra = {}) => ({
  id: ID, kind, seriesLabel: "Seri 1", measuredAt: new Date("2026-12-01T07:30:45.000Z"),
  measuredBy: "Ada", note: null, version: 1, ...EMPTY, ...values, ...extra,
});
const soil = (dry, wet, extra) => row("SOIL_MOISTURE", { dryAdcCount: dry, wetAdcCount: wet }, extra);
const ads = (channel, device, meter, extra) =>
  row("ADS1115_MULTIMETER", { adsChannel: channel, adsMv: decimal(device), multimeterMv: decimal(meter) }, extra);
const groupsOf = (rows) => stats.calibrationGroups(rows.map(trials.toTrialDto));

test("each kind takes its own values and nothing else", () => {
  for (const kind of contracts.CALIBRATION_KINDS) {
    const result = parse(kind);
    assert.equal(result.success, true, kind);
    assert.equal(result.data.measuredAt, "2026-12-01T07:30:00.000Z");
    assert.equal(result.data.note, null);
    for (const other of contracts.CALIBRATION_KINDS.filter((item) => item !== kind)) {
      assert.equal(parse(kind, VALUES[other]).success, false, `${kind} with ${other}`);
    }
    for (const name of Object.keys(VALUES[kind])) {
      assert.deepEqual(errorPaths(parse(kind, { [name]: undefined })), [name]);
    }
  }
  assert.equal(parse("PUMP").success, false);
  assert.equal(parse("SOIL_WATER_HOLDING").data.drainedWetSoilG, "145.5");
  assert.equal(parse("SOIL_MOISTURE", { seriesLabel: "  Seri   1 " }).data.seriesLabel, "Seri 1");
});

test("limits match the database checks", () => {
  for (const [kind, extra] of [
    ["SOIL_MOISTURE", { dryAdcCount: "4095", wetAdcCount: "0" }],
    ["SOIL_WATER_HOLDING", { drainedWetSoilG: "100" }],
    ["FILTER_CONTROL", { filterBefore: "-1,5", filterAfter: "0" }],
    ["ADS1115_MULTIMETER", { adsChannel: 6, adsMv: "0", multimeterMv: "0" }],
  ]) {
    assert.equal(parse(kind, extra).success, true, JSON.stringify(extra));
  }
  for (const [kind, extra, path] of [
    ["SOIL_MOISTURE", { dryAdcCount: "4096" }, "dryAdcCount"],
    ["SOIL_MOISTURE", { wetAdcCount: "-1" }, "wetAdcCount"],
    ["SOIL_MOISTURE", { wetAdcCount: "12,5" }, "wetAdcCount"],
    ["SOIL_MOISTURE", { dryAdcCount: "1300" }, "dryAdcCount"],
    ["SOIL_WATER_HOLDING", { drainedWetSoilG: "99,99" }, "drainedWetSoilG"],
    ["FILTER_CONTROL", { filterUnit: "  " }, "filterUnit"],
    ["FILTER_CONTROL", { filterBefore: "0,1234567" }, "filterBefore"],
    ["ADS1115_MULTIMETER", { adsChannel: 7 }, "adsChannel"],
    ["ADS1115_MULTIMETER", { adsChannel: null }, "adsChannel"],
    ["ADS1115_MULTIMETER", { adsMv: "-1" }, "adsMv"],
    ["ADS1115_MULTIMETER", { seriesLabel: "a\0b" }, "seriesLabel"],
    ["ADS1115_MULTIMETER", { measuredAt: "2099-01-01T00:00" }, "measuredAt"],
  ]) {
    const result = parse(kind, extra);
    assert.equal(result.success, false, JSON.stringify(extra));
    assert.deepEqual(errorPaths(result), [path]);
  }
});

test("mean and sample deviation, with no deviation for one trial", () => {
  assert.equal(stats.summarize([]), null);
  assert.deepEqual(stats.summarize([4]), { n: 1, mean: 4, sd: null });
  const summary = stats.summarize([2, 4, 6]);
  assert.equal(summary.mean, 4);
  near(summary.sd, 2);
  near(stats.summarize([-3, 1]).mean, -1);
});

test("soil moisture gives whole firmware values from the means", () => {
  const [group] = groupsOf([soil(2900, 1300), soil(2911, 1310)]);
  assert.equal(group.n, 2);
  assert.deepEqual(group.results.map(({ summary }) => summary.mean), [2905.5, 1305]);
  assert.deepEqual(group.firmware, { dryRaw: 2906, wetRaw: 1305 });
});

test("results keep their sign and unit", () => {
  const [holding, filter, voltage] = groupsOf([
    row("SOIL_WATER_HOLDING", { drainedWetSoilG: decimal("145.5") }),
    row("FILTER_CONTROL", {
      filterMetric: "Bulanıklık", filterUnit: "NTU", filterBefore: decimal("0.3"), filterAfter: decimal("0.1"),
    }),
    ads(2, "500.1", "502"),
  ]);
  const read = (group) => group.results.map(({ summary, unit }) => [summary.mean, unit]);
  assert.deepEqual(read(holding), [[45.5, "g"], [45.5, "g/100 g"]]);
  assert.deepEqual(read(filter), [[0.3, "NTU"], [0.1, "NTU"], [-0.2, "NTU"]]);
  assert.deepEqual(read(voltage), [[-1.9, "mV"]]);
  assert.equal(holding.firmware, null);
  assert.equal(forms.trialSummary(trials.toTrialDto(ads(2, "502", "500.1"))), "Fark (ADS1115 − multimetre): +1,9 mV");
});

test("only comparable trials share a mean", () => {
  const filter = (metric, unit) =>
    row("FILTER_CONTROL", { filterMetric: metric, filterUnit: unit, filterBefore: decimal("2"), filterAfter: decimal("1") });
  const groups = groupsOf([
    ads(1, "10", "8"), ads(2, "10", "8"), ads(1, "10", "12"), ads(1, "10", "8", { seriesLabel: "Seri 2" }),
    filter("pH", "pH"), filter("İletkenlik", "mS/cm"), filter("İletkenlik", "µS/cm"),
  ]);
  assert.deepEqual(groups.map(forms.groupTitle), [
    "Seri 1 · Kanal 1", "Seri 1 · Kanal 2", "Seri 2 · Kanal 1",
    "Seri 1 · pH (pH)", "Seri 1 · İletkenlik (mS/cm)", "Seri 1 · İletkenlik (µS/cm)",
  ]);
  assert.equal(groups[0].n, 2);
  assert.equal(groups[0].results[0].summary.mean, 0);
  near(groups[0].results[0].summary.sd, Math.sqrt(8));
});

/** Just enough of Prisma to page, filter and sort by the query it is given. */
const table = (rows) => ({
  count: async ({ where }) => rows.filter((item) => item.kind === where.kind).length,
  findMany: async ({ where = {}, skip = 0, take = Infinity }) =>
    rows
      .filter((item) => !where.kind || item.kind === where.kind)
      .filter(({ measuredAt }) => !where.measuredAt || (measuredAt >= where.measuredAt.gte && measuredAt < where.measuredAt.lt))
      .slice(skip, skip + take),
});
const pumpRow = (ml, extra = {}) => ({
  id: ID, measuredAt: new Date("2026-12-01T00:00:00Z"), seconds: decimal("1"), milliliters: decimal(String(ml)),
  measuredBy: "Ada", note: null, version: 1, ...extra,
});

test("statistics cover every trial, not the visible page", async () => {
  const rows = Array.from({ length: 23 }, (_, index) => soil(2000 + index, 1000));
  const prisma = { calibrationTrial: table(rows), pumpCalibration: table([10, 12, 14, 16, 18, 80].map((ml) => pumpRow(ml))) };

  const page = await trials.listCalibrationTrials(prisma, "SOIL_MOISTURE", 99);
  assert.deepEqual([page.entries.length, page.page, page.pageCount, page.total], [3, 3, 3, 23]);
  assert.equal((await trials.listCalibrationTrials(prisma, "FILTER_CONTROL", 1)).total, 0);

  const { groups, pump } = await trials.getCalibrationStats(prisma);
  assert.equal(groups[0].n, 23);
  assert.equal(groups[0].results[0].summary.mean, 2011);
  assert.deepEqual([pump.all.n, pump.all.mean], [6, 25]);
  // The watering page keeps its own estimate over the newest five.
  assert.deepEqual([pump.estimate.n, pump.estimate.mean], [5, 14]);
});

test("the report range includes its start and excludes its end", async () => {
  const start = new Date("2026-12-01T00:00:00Z");
  const end = new Date("2026-12-08T00:00:00Z");
  const prisma = {
    calibrationTrial: table([soil(2, 1, { id: "end", measuredAt: end }), soil(2, 1, { id: "start", measuredAt: start })]),
    pumpCalibration: table([pumpRow(1, { id: "end", measuredAt: end }), pumpRow(1, { id: "start", measuredAt: start })]),
  };
  const result = await trials.listCalibrationTrialsInRange(prisma, { start, end });
  assert.deepEqual(result.trials.map(({ id }) => id), ["start"]);
  assert.deepEqual(result.pumpTrials.map(({ id }) => id), ["start"]);
});

test("a failed read rejects instead of looking empty", async () => {
  const fail = async () => { throw new Error("down"); };
  const prisma = { calibrationTrial: { count: fail, findMany: fail }, pumpCalibration: table([]) };
  await assert.rejects(trials.getCalibrationStats(prisma));
  await assert.rejects(trials.listCalibrationTrials(prisma, "SOIL_MOISTURE", 1));
});

test("a create runs once, and other content under its id is a conflict", async () => {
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
    calibrationTrial: { create: async ({ data }) => created.push(data) },
  };
  const db = { $transaction: async (run) => run(tx) };
  assert.equal((await trials.createTrial(db, parse("SOIL_MOISTURE").data)).status, "created");
  assert.equal((await trials.createTrial(db, parse("SOIL_MOISTURE").data)).status, "replayed");
  assert.equal((await trials.createTrial(db, parse("SOIL_MOISTURE", { dryAdcCount: "2901" }).data)).status, "conflict");
  assert.equal(receipts.get(ID).kind, "CALIBRATION_TRIAL");
  assert.equal(created.length, 1);
});

test("changes need the right version and kind, and leave a correction", async () => {
  const stored = soil(2900, 1300, { version: 2 });
  const matches = (where) => Object.entries(where).every(([key, value]) => stored[key] === value);
  const corrections = [];
  const db = {
    $transaction: async (run) => run(db),
    experimentCorrection: { create: async ({ data }) => corrections.push(data) },
    calibrationTrial: {
      findFirst: async ({ where }) => (matches(where) ? stored : null),
      findUnique: async ({ where }) => (where.id === ID ? { id: ID } : null),
      updateMany: async ({ where }) => ({ count: matches(where) ? 1 : 0 }),
      deleteMany: async ({ where }) => ({ count: matches(where) ? 1 : 0 }),
    },
  };
  const update = (kind, expectedVersion, extra = {}) =>
    contracts.trialUpdateSchema.parse({ kind, expectedVersion, ...common, ...VALUES[kind], ...extra });

  assert.equal((await trials.updateTrial(db, ID, update("SOIL_MOISTURE", 2, { dryAdcCount: "2950" }))).status, "ok");
  assert.equal((await trials.updateTrial(db, ID, update("SOIL_MOISTURE", 1))).status, "conflict");
  assert.equal((await trials.updateTrial(db, ID, update("SOIL_WATER_HOLDING", 2))).status, "conflict");
  assert.equal((await trials.deleteTrial(db, ID, 1)).status, "conflict");
  assert.equal((await trials.deleteTrial(db, NEW_ID, 2)).status, "missing");
  assert.equal((await trials.deleteTrial(db, ID, 2)).status, "ok");
  assert.deepEqual(corrections.map(({ entity, action }) => [entity, action]), [
    ["CALIBRATION_TRIAL", "UPDATE"], ["CALIBRATION_TRIAL", "DELETE"],
  ]);
  assert.ok(corrections[0].changedFields.includes("dryAdcCount"));
});

test("an untouched edit form sends back exactly what is stored", () => {
  const none = { series: [], metrics: [], units: [] };
  for (const stored of [
    soil(2900, 1300),
    row("SOIL_WATER_HOLDING", { drainedWetSoilG: decimal("145.5") }),
    row("FILTER_CONTROL", { filterMetric: "PM2.5", filterUnit: "v1.0", filterBefore: decimal("-0.3"), filterAfter: decimal("0.1") }),
    ads(3, "500.1", "502"),
  ]) {
    const dto = trials.toTrialDto(stored);
    const values = forms.trialFormValues(dto.kind, dto, none, new Date());
    const form = new FormData();
    for (const [key, value] of Object.entries(values)) form.set(key, String(value));
    const parsed = contracts.trialUpdateSchema.parse({
      ...forms.trialFormToFields(dto.kind, form, dto), expectedVersion: dto.version,
    });
    const { id, version, ...expected } = dto;
    assert.equal(id, ID);
    assert.deepEqual(parsed, { ...expected, expectedVersion: version });
  }
});

test("a new form offers the newest names, and links keep the other pages", () => {
  const groups = groupsOf([
    row("FILTER_CONTROL", { filterMetric: "Bulanıklık", filterUnit: "NTU", filterBefore: decimal("2"), filterAfter: decimal("1") }),
    soil(2, 1, { seriesLabel: "Başka" }),
  ]);
  const options = forms.trialOptions(groups, "FILTER_CONTROL");
  assert.deepEqual(options, { series: ["Seri 1"], metrics: ["Bulanıklık"], units: ["NTU"] });
  const values = forms.trialFormValues("FILTER_CONTROL", null, options, new Date());
  assert.deepEqual([values.seriesLabel, values.filterMetric, values.filterBefore], ["Seri 1", "Bulanıklık", ""]);

  assert.equal(forms.calibrationHref({ nem: 2, su: 1 }, "ads", 3), "/calibration?nem=2&ads=3");
  assert.equal(forms.calibrationHref({ nem: 2 }, "nem", 1), "/calibration");
});

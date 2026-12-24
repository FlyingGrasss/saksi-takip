import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

// The database and the editor guard are stubs: nothing here connects.
const src = new URL("../src/", import.meta.url);
const stubs = {
  "@/lib/db": "export const prisma = globalThis.__settingsTest.db;",
  "@/lib/editor/guard":
    "export const requireEditorWrite = async () => globalThis.__settingsTest.guard;",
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

const decimal = (value) => ({ toFixed: () => value });
const seed = () => ({
  id: 1,
  startDate: null,
  endDate: null,
  plannedSampleSeconds: 5,
  plannedDeviceId: null,
  pumpFlowOverrideMlPerSecond: null,
  sharedMoistureMinPct: null,
  sharedMoistureMaxPct: null,
  voltageDeltaMv: null,
  voltageWindowMinutes: 10,
  wateringDeficitMl: decimal("0"),
  maxWeighInAgeHours: 24,
  offlineAfterSeconds: 120,
  dailyDueMinute: 1380,
  version: 1,
});

let row;
let corrections;
let auditFails;
const matches = ({ where }) => row?.id === where.id && row.version === where.version;
const db = {
  $transaction: async (run) => {
    const saved = { row, corrections: [...corrections] };
    try {
      return await run(db);
    } catch (error) {
      ({ row, corrections } = saved);
      throw error;
    }
  },
  experimentSettings: {
    findUniqueOrThrow: async () => {
      if (!row) throw new Error("no row");
      return row;
    },
    findFirst: async (args) => (matches(args) ? row : null),
    updateMany: async (args) => {
      if (!matches(args)) return { count: 0 };
      row = { ...row, ...args.data, version: row.version + 1 };
      return { count: 1 };
    },
  },
  experimentCorrection: {
    create: async ({ data }) => {
      if (auditFails) throw new Error("audit failed");
      corrections.push(data);
    },
  },
};
const reset = () => {
  row = seed();
  corrections = [];
  auditFails = false;
  globalThis.__settingsTest = { db, guard: { ok: true } };
};
reset();

const { settingsUpdateSchema } = await import("../src/lib/settings/contracts.ts");
const { experimentDay, experimentDayText } = await import("../src/lib/settings/experiment-day.ts");
const { getExperimentSettings, updateExperimentSettings } = await import(
  "../src/lib/settings/store.ts"
);
const forms = await import("../src/app/settings/forms.ts");
const { PATCH } = await import("../src/app/api/settings/route.ts");

const payload = (extra) => ({
  expectedVersion: 1,
  startDate: "",
  endDate: "",
  sharedMoistureMinPct: "",
  sharedMoistureMaxPct: "",
  voltageDeltaMv: "",
  voltageWindowMinutes: 10,
  wateringDeficitMl: "0",
  maxWeighInAgeHours: 24,
  offlineAfterSeconds: 120,
  dailyDueMinute: 1380,
  pumpFlowOverrideMlPerSecond: "",
  plannedSampleSeconds: 5,
  plannedDeviceId: "",
  ...extra,
});
const parse = (extra) => settingsUpdateSchema.safeParse(payload(extra));

test("the experiment day follows Istanbul days, with the start date as day 1", () => {
  const settings = { startDate: "2026-12-10", endDate: "2026-12-12" };
  const at = (iso, value = settings) => experimentDay(value, new Date(iso));
  assert.deepEqual(at("2026-12-09T20:59:59Z"), { status: "not_started" });
  assert.deepEqual(at("2026-12-09T21:00:00Z"), { status: "running", day: 1 });
  assert.deepEqual(at("2026-12-10T21:00:00Z"), { status: "running", day: 2 });
  assert.deepEqual(at("2026-12-12T20:59:59Z"), { status: "running", day: 3 });
  assert.deepEqual(at("2026-12-12T21:00:00Z"), { status: "finished" });

  const open = { startDate: "2026-12-10", endDate: null };
  assert.deepEqual(at("2027-01-01T09:00:00Z", open), { status: "running", day: 23 });
  const unset = at("2026-12-10T09:00:00Z", { startDate: null, endDate: "2026-12-12" });
  assert.deepEqual(unset, { status: "not_set" });
  assert.equal(experimentDayText(unset), "Başlangıç tarihi ayarlanmadı");
  assert.equal(experimentDayText({ status: "running", day: 3 }), "3. gün");
});

test("limits match the database checks and blanks stay unset", () => {
  const blank = parse({});
  assert.equal(blank.success, true);
  for (const key of ["startDate", "endDate", "sharedMoistureMinPct", "voltageDeltaMv", "plannedDeviceId"]) {
    assert.equal(blank.data[key], null);
  }
  const accepted = [
    { startDate: "2026-12-01", endDate: "2026-12-01" },
    { sharedMoistureMinPct: "0", sharedMoistureMaxPct: "100" },
    { sharedMoistureMinPct: "9,5", sharedMoistureMaxPct: "10" },
    { voltageDeltaMv: "999999,99" },
    { voltageWindowMinutes: 60, maxWeighInAgeHours: 168, offlineAfterSeconds: 3600 },
    { dailyDueMinute: 0 },
    { pumpFlowOverrideMlPerSecond: "0,001" },
    { plannedSampleSeconds: 3600, plannedDeviceId: "esp32-main" },
  ];
  for (const extra of accepted) assert.equal(parse(extra).success, true, JSON.stringify(extra));

  const rejected = [
    ["startDate", { startDate: "2026-02-30" }],
    ["endDate", { startDate: "2026-12-02", endDate: "2026-12-01" }],
    ["sharedMoistureMinPct", { sharedMoistureMaxPct: "10" }],
    ["sharedMoistureMaxPct", { sharedMoistureMinPct: "10" }],
    ["sharedMoistureMaxPct", { sharedMoistureMinPct: "20", sharedMoistureMaxPct: "10" }],
    ["sharedMoistureMaxPct", { sharedMoistureMinPct: "20", sharedMoistureMaxPct: "100,01" }],
    ["voltageDeltaMv", { voltageDeltaMv: "0" }],
    ["voltageWindowMinutes", { voltageWindowMinutes: 61 }],
    ["voltageWindowMinutes", { voltageWindowMinutes: null }],
    ["wateringDeficitMl", { wateringDeficitMl: "" }],
    ["wateringDeficitMl", { wateringDeficitMl: "-1" }],
    ["maxWeighInAgeHours", { maxWeighInAgeHours: 0 }],
    ["offlineAfterSeconds", { offlineAfterSeconds: 29 }],
    ["dailyDueMinute", { dailyDueMinute: 1440 }],
    ["pumpFlowOverrideMlPerSecond", { pumpFlowOverrideMlPerSecond: "0" }],
    ["plannedSampleSeconds", { plannedSampleSeconds: 4 }],
    ["plannedDeviceId", { plannedDeviceId: "a b" }],
    ["plannedDeviceId", { plannedDeviceId: "a".repeat(36) }],
  ];
  for (const [path, extra] of rejected) {
    const result = parse(extra);
    assert.equal(result.success, false, JSON.stringify(extra));
    assert.equal(result.error.issues[0].path[0], path, JSON.stringify(extra));
  }
  assert.equal(parse({ startPump: true }).success, false);
});

test("the form returns stored values unchanged", async () => {
  reset();
  row = {
    ...row,
    startDate: new Date("2026-12-01T00:00:00Z"),
    pumpFlowOverrideMlPerSecond: decimal("12.5"),
    dailyDueMinute: 65,
  };
  const stored = await getExperimentSettings(db);
  assert.equal(stored.startDate, "2026-12-01");
  const values = forms.settingsFormValues(stored);
  assert.deepEqual([values.pumpFlowOverrideMlPerSecond, values.dailyDueMinute], ["12,5", "01:05"]);
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  const { expectedVersion, ...fields } = settingsUpdateSchema.parse(
    forms.settingsFormToPayload(form, stored.version),
  );
  const { version, ...rest } = stored;
  assert.deepEqual([expectedVersion, fields], [version, rest]);

  form.set("dailyDueMinute", "");
  assert.ok(Number.isNaN(forms.settingsFormToPayload(form, 1).dailyDueMinute));
});

test("a missing row is an error, not defaults", async () => {
  reset();
  row = null;
  await assert.rejects(getExperimentSettings(db));
});

test("one version wins once, with history; no-op and failed audit write nothing", async () => {
  reset();
  const input = parse({ startDate: "2026-12-01", voltageDeltaMv: "50" }).data;
  assert.equal((await updateExperimentSettings(db, input)).status, "ok");
  assert.equal((await updateExperimentSettings(db, input)).status, "conflict");
  assert.deepEqual([row.version, corrections.length], [2, 1]);
  assert.deepEqual([corrections[0].entity, corrections[0].entityId], ["SETTINGS", "1"]);

  assert.equal((await updateExperimentSettings(db, { ...input, expectedVersion: 2 })).status, "ok");
  assert.deepEqual([row.version, corrections.length], [2, 1]);

  auditFails = true;
  const next = parse({ expectedVersion: 2, voltageDeltaMv: "60" }).data;
  await assert.rejects(updateExperimentSettings(db, next));
  assert.deepEqual([row.version, row.voltageDeltaMv], [2, "50"]);
});

test("the route checks the editor before the body and reports its outcomes", async () => {
  reset();
  const request = (body) =>
    new Request("http://test/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  globalThis.__settingsTest.guard = { ok: false, response: new Response(null, { status: 401 }) };
  const refused = request(payload({}));
  assert.equal((await PATCH(refused)).status, 401);
  assert.equal(refused.bodyUsed, false);

  globalThis.__settingsTest.guard = { ok: true };
  const invalid = await PATCH(request(payload({ offlineAfterSeconds: 1 })));
  assert.equal(invalid.status, 422);
  assert.ok((await invalid.json()).fieldErrors.offlineAfterSeconds);
  assert.equal((await PATCH(request(payload({ offlineAfterSeconds: 60 })))).status, 200);
  assert.equal((await PATCH(request(payload({ offlineAfterSeconds: 90 })))).status, 409);
  assert.equal(row.offlineAfterSeconds, 60);
});

test("the ingest address comes only from a configured https origin", () => {
  assert.equal(forms.ingestAddress(undefined, "https://a.example/x"), "https://a.example/api/ingest");
  assert.equal(
    forms.ingestAddress("http://localhost:3000", "https://a.example"),
    "https://a.example/api/ingest",
  );
  assert.equal(forms.ingestAddress("nonsense", undefined), null);
});

test("settings never reach ingest, and the page reads no secret", () => {
  const read = (path) => readFileSync(new URL(path, src), "utf8");
  for (const path of ["lib/ingest.ts", "app/api/ingest/route.ts"]) {
    assert.doesNotMatch(read(path), /experimentSettings|lib\/settings/);
  }
  assert.doesNotMatch(read("app/settings/page.tsx"), /INGEST_TOKEN|WIFI/);
});

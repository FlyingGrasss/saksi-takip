import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";

// The database and the editor guard are stubs: nothing here connects.
const src = new URL("../src/", import.meta.url);
const stubs = {
  "server-only": "",
  "@/lib/db": "export const prisma = globalThis.__journalTest.db;",
  "@/lib/editor/guard":
    "export const requireEditorWrite = async () => globalThis.__journalTest.guard;",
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
const DAY = "2026-12-10";
const SETTINGS = { startDate: "2026-12-01", endDate: "2026-12-20", dailyDueMinute: 1380 };
/** 23:00 in Istanbul on DAY. */
const DUE = new Date("2026-12-10T20:00:00.000Z");

let state;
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
  experimentCreateReceipt: {
    createMany: async ({ data: [receipt] }) => {
      if (state.receipts.some(({ id }) => id === receipt.id)) return { count: 0 };
      state.receipts.push(receipt);
      return { count: 1 };
    },
    findUnique: async ({ where }) => state.receipts.find(({ id }) => id === where.id) ?? null,
  },
  experimentCorrection: {
    create: async ({ data }) => {
      if (state.auditFails) throw new Error("audit");
      state.corrections.push(data);
    },
  },
};
/** Enough of one Prisma model for versioned writes. */
const table = (name) => {
  const match = (where) => (row) =>
    row.id === where.id && (where.version === undefined || row.version === where.version);
  const find = async ({ where }) => structuredClone(state[name].find(match(where)) ?? null);
  return {
    create: async ({ data }) =>
      state[name].push({
        completedAt: null,
        completedBy: null,
        ...data,
        version: 1,
        ...(name === "entries" ? { assets: [] } : {}),
      }),
    findFirst: find,
    findUnique: find,
    updateMany: async ({ where, data: { version, ...data } }) => {
      const row = state[name].find(match(where));
      if (!row) return { count: 0 };
      Object.assign(row, data, { version: row.version + version.increment });
      return { count: 1 };
    },
    deleteMany: async ({ where }) => {
      const before = state[name].length;
      state[name] = state[name].filter((row) => !match(where)(row));
      return { count: before - state[name].length };
    },
  };
};
db.journalEntry = table("entries");
db.journalTask = table("tasks");

beforeEach(() => {
  state = { entries: [], tasks: [], receipts: [], corrections: [], auditFails: false };
  globalThis.__journalTest.guard = { ok: true };
});
globalThis.__journalTest = { db, guard: { ok: true } };

const coverage = await import("../src/lib/journal/coverage.ts");
const contracts = await import("../src/lib/journal/contracts.ts");
const journal = await import("../src/lib/journal/journal.ts");
const forms = await import("../src/app/journal/forms.ts");
const entries = await import("../src/app/api/journal-entries/route.ts");
const entry = await import("../src/app/api/journal-entries/[id]/route.ts");
const tasks = await import("../src/app/api/journal-tasks/route.ts");
const task = await import("../src/app/api/journal-tasks/[id]/route.ts");

const pots = [1, 2, 3, 4, 5, 6].map((id) => ({ id, number: id, name: null }));
const presence = (value) => ({
  soilMoisture: value,
  soilTempC: value,
  airTempC: value,
  airHumidity: value,
  electrodes: Array(6).fill(value),
});
const facts = (extra = {}) => ({ pots, weighedPotIds: [], readings: presence(false), ...extra });
const request = (body, method = "POST") =>
  new Request("https://example.test/api", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const at = (id) => ({ params: Promise.resolve({ id }) });
const send = (handler, id, body) => handler(request(body, "PATCH"), at(id));
const formData = (values) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return form;
};

const newTask = { id: uuid(1), day: DAY, title: "Saksıları tart", addedBy: "Ada" };
const newEntry = {
  id: uuid(2),
  kind: "PROBLEM",
  occurredAt: "2026-12-10T09:15",
  recordedBy: "Ada",
  body: "Yaprak soldu",
};

test("a gap is pending until the deadline and missing from it on", () => {
  const before = coverage.buildCoverage(DAY, SETTINGS, new Date(DUE.getTime() - 1), facts());
  assert.equal(before.dueAt, DUE.toISOString());
  assert.deepEqual(before.counts, { done: 0, pending: 16, missing: 0, not_applicable: 0 });
  const after = coverage.buildCoverage(DAY, SETTINGS, DUE, facts());
  assert.deepEqual(after.counts, { done: 0, pending: 0, missing: 16, not_applicable: 0 });
});

test("each item follows its own data, and a backfill closes an old gap", () => {
  const readings = { ...presence(true), airHumidity: false };
  readings.electrodes = [true, true, false, true, true, true];
  const late = new Date("2026-12-15T00:00:00.000Z");
  const result = coverage.buildCoverage(DAY, SETTINGS, late, facts({ weighedPotIds: [2], readings }));
  const missing = result.items.filter((item) => item.state === "missing").map((item) => item.key);
  assert.deepEqual(missing, [
    "weigh_in:1",
    "weigh_in:3",
    "weigh_in:4",
    "weigh_in:5",
    "weigh_in:6",
    "shared:airHumidity",
    "electrode:3",
  ]);
  assert.ok(
    result.items.filter((item) => item.group === "shared").every((item) => item.potId === null),
  );
  const filled = facts({ weighedPotIds: [1, 2, 3, 4, 5, 6], readings: presence(true) });
  assert.equal(coverage.buildCoverage(DAY, SETTINGS, late, filled).counts.done, 16);
});

test("days outside the experiment never warn, but existing data still shows", () => {
  const cases = [
    [DAY, { ...SETTINGS, startDate: null }, "start_not_set"],
    ["2026-11-30", SETTINGS, "before_start"],
    ["2026-12-21", SETTINGS, "after_end"],
  ];
  const late = new Date("2027-01-01T00:00:00.000Z");
  for (const [day, settings, exemption] of cases) {
    const result = coverage.buildCoverage(day, settings, late, facts({ weighedPotIds: [1] }));
    assert.equal(result.exemption, exemption);
    assert.deepEqual(result.counts, { done: 1, pending: 0, missing: 0, not_applicable: 15 });
  }
  for (const day of [SETTINGS.startDate, SETTINGS.endDate]) {
    assert.equal(coverage.buildCoverage(day, SETTINGS, late, facts()).counts.missing, 16);
  }
});

test("getDailyCoverage asks for the Istanbul day and never hides a failure", async () => {
  const seen = {};
  const client = {
    pot: { findMany: async () => pots },
    weightEntry: {
      groupBy: async ({ where }) => {
        seen.weighIns = where.measuredAt;
        return [{ potId: 4 }];
      },
    },
    $transaction: async (run) => run(client),
    $executeRawUnsafe: async () => 0,
    $queryRaw: async (sql, ...values) => {
      // The device sends 0 mV for a channel it cannot read: not a measurement.
      assert.match(sql.join("?"), /"electrodeMv"\[channel\] <> 0/);
      seen.readings = values.slice(1);
      return [presence(true)];
    },
  };
  const result = await coverage.getDailyCoverage(DAY, SETTINGS, DUE, client);
  const [start, end] = ["2026-12-09T21:00:00.000Z", "2026-12-10T21:00:00.000Z"].map(
    (iso) => new Date(iso),
  );
  assert.deepEqual(seen.weighIns, { gte: start, lt: end });
  assert.deepEqual(seen.readings, [start, end]);
  assert.deepEqual(result.counts, { done: 11, pending: 0, missing: 5, not_applicable: 0 });

  client.$queryRaw = async () => {
    throw new Error("offline");
  };
  await assert.rejects(coverage.getDailyCoverage(DAY, SETTINGS, DUE, client), /offline/);
  await assert.rejects(coverage.getDailyCoverage("2026-02-30", SETTINGS, DUE, client), RangeError);
});

test("the period query is half-open and reports what it left out", async () => {
  const seen = {};
  const row = { ...newEntry, occurredAt: DUE, assets: [], version: 1 };
  const client = {
    journalEntry: {
      findMany: async (args) => {
        seen.entries = args;
        return [row, { ...row, id: uuid(3) }];
      },
    },
    journalTask: {
      findMany: async (args) => {
        seen.tasks = args;
        return [];
      },
    },
  };
  const range = {
    start: new Date("2026-12-09T21:00:00.000Z"),
    end: new Date("2026-12-10T21:00:00.000Z"),
  };
  const result = await journal.getJournalPeriod(client, range, 1);
  assert.deepEqual(seen.entries.where.occurredAt, { gte: range.start, lt: range.end });
  const day = new Date(`${DAY}T00:00:00.000Z`);
  assert.deepEqual(seen.tasks.where.day, { gte: day, lte: day });
  assert.equal(seen.entries.take, 2);
  assert.equal(result.entries.length, 1);
  assert.equal(result.moreEntries, true);
  assert.equal(result.moreTasks, false);
});

test("every write checks the editor before it reads the body", async () => {
  globalThis.__journalTest.guard = { ok: false, response: new Response(null, { status: 401 }) };
  const calls = [
    (req) => entries.POST(req),
    (req) => tasks.POST(req),
    (req) => entry.PATCH(req, at(uuid(1))),
    (req) => entry.DELETE(req, at(uuid(1))),
    (req) => task.PATCH(req, at(uuid(1))),
    (req) => task.DELETE(req, at(uuid(1))),
  ];
  for (const call of calls) {
    const req = request(newTask);
    assert.equal((await call(req)).status, 401);
    assert.equal(req.bodyUsed, false);
  }
});

test("a repeated create adds one task, and other content is refused", async () => {
  assert.equal((await tasks.POST(request(newTask))).status, 201);
  assert.equal((await tasks.POST(request(newTask))).status, 200);
  assert.equal((await tasks.POST(request({ ...newTask, title: "Başka" }))).status, 409);
  assert.equal(state.tasks.length, 1);
  assert.equal(state.tasks[0].day.toISOString(), `${DAY}T00:00:00.000Z`);
});

test("a task is ticked, corrected with its tick, unticked and deleted", async () => {
  await tasks.POST(request(newTask));
  const dto = (row) => ({ ...row, completedAt: row.completedAt && String(row.completedAt) });
  const patch = (body) => send(task.PATCH, newTask.id, body);

  const tick = forms.taskToggleToFields(
    formData({ completedBy: "Deniz", completedAt: "2026-12-10T10:30" }),
    dto(state.tasks[0]),
  );
  assert.equal((await patch({ ...tick, expectedVersion: 1 })).status, 200);
  assert.equal(state.tasks[0].completedAt, "2026-12-10T07:30:00.000Z");
  assert.equal(state.tasks[0].completedBy, "Deniz");
  assert.equal((await patch({ ...tick, expectedVersion: 1 })).status, 409);

  const edit = forms.taskEditToFields(
    formData({ title: "Hepsini tart", addedBy: "Ada" }),
    dto(state.tasks[0]),
  );
  assert.equal((await patch({ ...edit, expectedVersion: 2 })).status, 200);
  assert.equal(state.tasks[0].title, "Hepsini tart");
  assert.equal(state.tasks[0].completedAt, "2026-12-10T07:30:00.000Z");

  const untick = forms.taskToggleToFields(formData({}), dto(state.tasks[0]));
  assert.equal((await patch({ ...untick, expectedVersion: 3 })).status, 200);
  assert.equal(state.tasks[0].completedAt, null);
  assert.equal(state.tasks[0].completedBy, null);

  const remove = (version) =>
    task.DELETE(request({ expectedVersion: version }, "DELETE"), at(newTask.id));
  assert.equal((await remove(4)).status, 200);
  assert.equal((await remove(4)).status, 404);
  assert.deepEqual(
    state.corrections.map(({ entity, action }) => `${entity} ${action}`),
    [...Array(3).fill("JOURNAL_TASK UPDATE"), "JOURNAL_TASK DELETE"],
  );
});

test("entries are edited and deleted with a history that hides private text", async () => {
  assert.equal((await entries.POST(request(newEntry))).status, 201);
  assert.equal(state.entries[0].occurredAt, "2026-12-10T06:15:00.000Z");
  const { id, ...fields } = newEntry;
  const change = { ...fields, body: "Yaprak düzeldi", expectedVersion: 1 };

  state.auditFails = true;
  assert.notEqual((await send(entry.PATCH, id, change)).status, 200);
  assert.equal(state.entries[0].body, newEntry.body);

  state.auditFails = false;
  assert.equal((await send(entry.PATCH, id, change)).status, 200);
  assert.equal((await send(entry.PATCH, id, change)).status, 409);
  const removed = await entry.DELETE(request({ expectedVersion: 2 }, "DELETE"), at(id));
  assert.equal(removed.status, 200);
  assert.equal(state.entries.length, 0);
  assert.equal(state.corrections.length, 2);
  assert.doesNotMatch(JSON.stringify(state.corrections), /Yaprak|Ada/);
});

test("limits match the columns and half a completion is refused", () => {
  const parse = (extra) => contracts.entryCreateSchema.safeParse({ ...newEntry, ...extra }).success;
  assert.equal(parse({ body: "a".repeat(2000) }), true);
  assert.equal(parse({ body: "a\r\n".repeat(999) }), true);
  const refused = [
    { body: "a".repeat(2001) },
    { body: "  " },
    { body: "a\0" },
    { kind: "" },
    { recordedBy: "a".repeat(81) },
    { occurredAt: "2099-01-01T10:00" },
    { occurredAt: "" },
    { potId: 1 },
  ];
  for (const extra of refused) assert.equal(parse(extra), false, JSON.stringify(extra));

  const update = { expectedVersion: 1, title: "Tart", addedBy: "Ada" };
  const half = [
    { completedBy: "Ada", completedAt: null },
    { completedBy: null, completedAt: "2026-12-10T10:00" },
  ];
  for (const extra of half) {
    assert.equal(contracts.taskUpdateSchema.safeParse({ ...update, ...extra }).success, false);
  }
  const parseDay = (day) => contracts.taskCreateSchema.safeParse({ ...newTask, day }).success;
  assert.deepEqual([DAY, "2026-02-30", ""].map(parseDay), [true, false, false]);
});

test("the page day defaults to today in Istanbul", () => {
  const now = new Date("2026-12-10T21:30:00.000Z");
  assert.equal(forms.parseDayParam(undefined, now), "2026-12-11");
  assert.equal(forms.parseDayParam("2026-02-30", now), "2026-12-11");
  assert.equal(forms.parseDayParam(["2026-12-01"], now), "2026-12-11");
  assert.equal(forms.parseDayParam("2026-12-01", now), "2026-12-01");
});

test("form helpers keep seconds, never guess a past time and skip present tasks", () => {
  const stored = { ...newEntry, occurredAt: "2026-12-10T06:15:42.000Z", photos: [], version: 1 };
  const values = forms.entryFormValues(stored, DAY, DUE);
  assert.equal(
    forms.entryFormToFields(formData(values), stored).occurredAt,
    "2026-12-10T09:15:42",
  );
  assert.equal(forms.entryFormValues(null, DAY, DUE).occurredAt, "2026-12-10T23:00");
  assert.equal(forms.entryFormValues(null, "2026-12-09", DUE).occurredAt, "");
  assert.deepEqual(forms.missingUsualTasks(["Saksıları tart"]), [
    "Elektrotları kontrol et",
    "Su deposunu kontrol et",
  ]);
});

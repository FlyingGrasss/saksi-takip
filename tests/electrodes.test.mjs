import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { after, test } from "node:test";

// No test here can reach a configured database: "@/lib/db" is a stub. The
// Postgres tests run only with ELECTRODE_TEST_DATABASE_URL on localhost.
const src = new URL("../src/", import.meta.url);
const stubs = {
  "@/lib/db": "export const prisma = globalThis.__electrodeTest.db;",
  "@/lib/editor/guard":
    "export const requireEditorWrite = async () => globalThis.__electrodeTest.guard;",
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
    const isBareSibling = /^\.\/[\w/-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const contracts = await import("../src/lib/electrodes/contracts.ts");
const electrodes = await import("../src/lib/electrodes/electrodes.ts");
const forms = await import("../src/app/electrodes/forms.ts");
const collection = await import("../src/app/api/electrodes/route.ts");
const item = await import("../src/app/api/electrodes/[id]/route.ts");

/** Matches the few Prisma filters that the module uses. */
const matches = (row, where) =>
  Object.entries(where).every(([key, want]) => {
    if (key === "OR") return want.some((option) => matches(row, option));
    const value = row[key];
    if (want === null || typeof want !== "object") return value === want;
    if (want instanceof Date) return value?.getTime() === want.getTime();
    return Object.entries(want).every(([operator, limit]) => {
      if (operator === "not") return value !== limit;
      if (value === null) return false;
      if (operator === "gt") return value > limit;
      if (operator === "lt") return value < limit;
      if (operator === "gte") return value >= limit;
      if (operator === "lte") return value <= limit;
      throw new Error(`unknown filter ${operator}`);
    });
  });

/** One writer at a time; a failed transaction restores the old rows. */
function memoryDb() {
  let state = { rows: [], receipts: [], corrections: [] };
  const find = (where) => state.rows.filter((row) => matches(row, where));
  const decimals = (row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        /(Mm|Mm2|MassG)$/.test(key) && value !== null ? { toFixed: () => value } : value,
      ]),
    );
  const db = {
    $transaction: async (work) => {
      const saved = structuredClone(state);
      try {
        return await work(db);
      } catch (error) {
        state = saved;
        throw error;
      }
    },
    $queryRaw: async () => [],
    electrode: {
      findFirst: async ({ where }) => structuredClone(find(where)[0] ?? null),
      findUnique: async ({ where }) => structuredClone(find(where)[0] ?? null),
      findMany: async ({ where }) => find(where).map(decimals),
      create: async ({ data }) => state.rows.push({ ...data, version: 1, assets: [] }),
      updateMany: async ({ where, data: { version, ...data } }) => {
        const rows = find(where);
        for (const row of rows) Object.assign(row, data, { version: row.version + version.increment });
        return { count: rows.length };
      },
      deleteMany: async ({ where }) => {
        const gone = find(where);
        state.rows = state.rows.filter((row) => !gone.includes(row));
        return { count: gone.length };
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
    experimentCorrection: {
      create: async ({ data }) => state.corrections.push(data),
      findMany: async ({ where }) => state.corrections.filter((row) => matches(row, where)),
    },
  };
  return db;
}

globalThis.__electrodeTest = { db: memoryDb(), guard: { ok: true } };

const typed = {
  potId: 1,
  position: "A",
  material: " Bakır ",
  lengthMm: "50,5",
  widthMm: "",
  thicknessMm: "",
  diameterMm: "",
  contactAreaMm2: "",
  startMassG: "5,3000",
  endMassG: "",
  oxidationNote: "",
  fittedOn: "2026-12-01",
  replacedOn: "",
};
const createInput = (extra = {}) =>
  contracts.electrodeCreateSchema.parse({ id: randomUUID(), ...typed, ...extra });
const updateInput = (expectedVersion, extra = {}) =>
  contracts.electrodeUpdateSchema.parse({ expectedVersion, ...typed, ...extra });
const badFields = (schema, extra) => {
  const result = schema.safeParse({ ...typed, ...extra });
  return result.success ? [] : [...new Set(result.error.issues.map(({ path }) => path.join(".")))];
};

test("input accepts a decimal comma and rejects impossible values", () => {
  const input = createInput();
  assert.deepEqual(
    [input.material, input.lengthMm, input.startMassG, input.endMassG, input.replacedOn],
    ["Bakır", "50.5", "5.3", null, null],
  );
  const id = randomUUID();
  const bad = (extra) => badFields(contracts.electrodeCreateSchema, { id, ...extra });
  assert.deepEqual(bad({ startMassG: "0" }), ["startMassG"]);
  assert.deepEqual(bad({ startMassG: "" }), ["startMassG"]);
  assert.deepEqual(bad({ endMassG: "1,00001" }), ["endMassG"]);
  assert.deepEqual(bad({ position: "C" }), ["position"]);
  assert.deepEqual(bad({ potId: Number.NaN }), ["potId"]);
  assert.deepEqual(bad({ fittedOn: "2026-02-30" }), ["fittedOn"]);
  assert.deepEqual(bad({ fittedOn: "2099-01-01" }), ["fittedOn"]);
  assert.deepEqual(bad({ replacedOn: "2026-11-30" }), ["replacedOn"]);
  assert.deepEqual(bad({ replacesId: randomUUID() }), ["replacesId"]);
  assert.deepEqual(bad({ previousEndMassG: "5" }), ["replacesId"]);
  assert.deepEqual(bad({ extra: 1 }), [""]);
});

test("mass loss is exact, and a gain stays a gain", () => {
  const loss = (startMassG, endMassG) => contracts.massLoss({ startMassG, endMassG });
  assert.equal(loss("5.3", null), null);
  assert.equal(loss("5.3", "5.1").grams, 0.2);
  assert.deepEqual(loss("5", "5.5"), { grams: -0.5, percent: -10 });
  assert.equal(forms.massLossText(loss("5", "4")), "1 g kayıp (%20)");
  assert.equal(forms.massLossText(loss("5", "5.5")), "0,5 g artış (%10)");
  assert.equal(forms.massLossText(loss("5", "5")), "Değişim yok (0 g)");
  assert.equal(forms.massLossText(null), null);
});

test("the contact area is only suggested for a clear shape", () => {
  const size = { lengthMm: "50", widthMm: "", thicknessMm: "", diameterMm: "" };
  const suggest = (extra) => contracts.suggestContactArea({ ...size, ...extra });
  assert.equal(suggest({ widthMm: "10" }).value, "1000");
  assert.equal(suggest({ widthMm: "10", thicknessMm: "1" }).value, "1120");
  assert.equal(suggest({ diameterMm: "2" }).value, "314,159");
  for (const unclear of [{}, { widthMm: "10", diameterMm: "2" }, { widthMm: "10", thicknessMm: "x" }]) {
    assert.equal(suggest(unclear), null);
  }
});

test("the replacement form keeps the old electrode's version and copies no measurement", () => {
  const current = {
    id: randomUUID(), potId: 3, position: "B", material: "Çinko", startMassG: "5",
    endMassG: "4.5", version: 7,
  };
  const values = forms.replaceFormValues(current, new Date("2026-12-20T22:00:00Z"));
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.set(key, String(value));
  const fields = forms.replaceFormToFields(form);
  assert.deepEqual(fields, values);
  assert.deepEqual(
    [fields.replacesId, fields.replacesVersion, fields.previousEndMassG, fields.startMassG],
    [current.id, 7, "4,5", ""],
  );
  assert.equal(fields.fittedOn, "2026-12-21");
});

test("routes check the editor first and explain an overlap in the form", async () => {
  const request = (method, body) =>
    new Request("http://test/api/electrodes", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const denied = request("POST", { bad: true });
  globalThis.__electrodeTest.guard = { ok: false, response: new Response(null, { status: 401 }) };
  assert.equal((await collection.POST(denied)).status, 401);
  assert.equal(denied.bodyUsed, false);
  globalThis.__electrodeTest.guard = { ok: true };

  const id = randomUUID();
  assert.equal((await collection.POST(request("POST", { id, ...typed }))).status, 201);
  assert.equal((await collection.POST(request("POST", { id, ...typed }))).status, 200);
  const overlap = await collection.POST(request("POST", { id: randomUUID(), ...typed }));
  assert.equal(overlap.status, 422);
  const body = await overlap.json();
  assert.equal(body.code, "electrode_overlap");
  assert.ok(body.fieldErrors.fittedOn);

  const context = { params: Promise.resolve({ id }) };
  const send = (method, payload) => item[method](request(method, payload), context);
  assert.equal((await send("PATCH", { expectedVersion: 1, ...typed, endMassG: "5" })).status, 200);
  assert.equal((await send("DELETE", { expectedVersion: 1 })).status, 409);
  assert.equal((await send("DELETE", { expectedVersion: 2 })).status, 200);
  assert.equal((await send("DELETE", { expectedVersion: 2 })).status, 404);
});

/** Needs an empty electrodes table. */
async function lifecycle(db) {
  const { createElectrode, updateElectrode, deleteElectrode, listElectrodes } = electrodes;
  const get = async (id) => (await listElectrodes(db)).find((entry) => entry.id === id);

  const first = createInput();
  assert.equal((await createElectrode(db, first)).status, "created");
  assert.equal((await createElectrode(db, createInput({ position: "B" }))).status, "created");
  assert.equal((await createElectrode(db, createInput({ potId: 2 }))).status, "created");

  // Replacement closes the old one on the same day, in one step.
  const second = createInput({
    fittedOn: "2026-12-10", replacesId: first.id, replacesVersion: 1, previousEndMassG: "5,4",
  });
  assert.equal((await createElectrode(db, second)).status, "created");
  assert.equal((await createElectrode(db, second)).status, "replayed");
  const closed = await get(first.id);
  assert.deepEqual([closed.replacedOn, closed.endMassG, closed.version], ["2026-12-10", "5.4", 2]);
  assert.ok(contracts.massLoss(closed).grams < 0);

  // A refused replacement changes nothing, including the old electrode.
  const refused = [
    [{ fittedOn: "2026-12-12", replacesId: second.id, replacesVersion: 9 }, "electrode_changed"],
    [{ fittedOn: "2026-12-09", replacesId: second.id, replacesVersion: 1 }, "invalid_dates"],
    [{ fittedOn: "2026-12-05", replacedOn: "2026-12-08" }, "electrode_overlap"],
    [{ fittedOn: "2026-11-01", replacedOn: "2026-12-02" }, "electrode_overlap"],
    [{ fittedOn: "2026-11-01", replacedOn: "2026-12-20" }, "electrode_overlap"],
    [{ fittedOn: "2026-11-01" }, "electrode_overlap"],
    [{ fittedOn: "2026-12-15" }, "electrode_overlap"],
  ];
  for (const [extra, code] of refused) {
    const input = createInput(extra);
    assert.equal((await createElectrode(db, input)).code, code, JSON.stringify(extra));
    assert.equal(await get(input.id), undefined);
  }
  assert.equal((await get(second.id)).replacedOn, null);
  const before = createInput({ fittedOn: "2026-11-01", replacedOn: "2026-12-01" });
  assert.equal((await createElectrode(db, before)).status, "created");

  // Edits run the same check and need the current version.
  const window = { fittedOn: "2026-12-01", endMassG: "5,4" };
  const edit = (version, extra) =>
    updateElectrode(db, first.id, updateInput(version, { ...window, ...extra }));
  assert.equal((await edit(2, { replacedOn: "2026-12-11" })).code, "electrode_overlap");
  assert.equal((await edit(2, { replacedOn: "" })).code, "electrode_overlap");
  assert.equal((await edit(1, { replacedOn: "2026-12-09" })).status, "conflict");
  assert.equal((await edit(2, { replacedOn: "2026-12-09" })).status, "ok");
  assert.equal((await updateElectrode(db, randomUUID(), updateInput(1))).status, "missing");

  const period = (start, end) =>
    electrodes.listElectrodeChanges(db, {
      start: new Date(`${start}T00:00:00+03:00`), end: new Date(`${end}T00:00:00+03:00`),
    });
  const flags = (rows) => rows.map(({ electrode, fitted, replaced }) => [electrode.id, fitted, replaced]);
  assert.deepEqual(flags(await period("2026-12-10", "2026-12-11")), [[second.id, true, false]]);
  assert.deepEqual(flags(await period("2026-12-09", "2026-12-10")), [[first.id, false, true]]);
  assert.deepEqual(flags(await period("2026-12-11", "2026-12-18")), []);

  assert.equal((await deleteElectrode(db, first.id, 2)).status, "conflict");
  assert.equal((await deleteElectrode(db, first.id, 3)).status, "ok");
  assert.equal((await deleteElectrode(db, first.id, 3)).status, "missing");
  assert.equal((await get(second.id)).replacedOn, null);

  const history = await db.experimentCorrection.findMany({ where: { entityId: first.id } });
  assert.deepEqual(
    history.map(({ action, fromVersion }) => [action, fromVersion]).sort((a, b) => a[1] - b[1]),
    [["UPDATE", 1], ["UPDATE", 2], ["DELETE", 3]],
  );
}

test("fit, replace, edit and delete keep positions free of overlaps", () => lifecycle(memoryDb()));

const url = process.env.ELECTRODE_TEST_DATABASE_URL;
if (url) {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(url).hostname), "test database must be local");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("../src/generated/prisma/client.ts");
  const connect = () =>
    new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 3 }) });
  const [one, two] = [connect(), connect()];
  after(() => Promise.all([one.$disconnect(), two.$disconnect()]));

  test("Postgres: the same life cycle", () => lifecycle(one));

  test("Postgres: of two simultaneous requests one gets the position", async () => {
    // Closed records, so the partial unique index cannot help here.
    for (let round = 0; round < 20; round += 1) {
      const dates = { potId: 4, fittedOn: "2026-10-01", replacedOn: "2026-10-20" };
      const other = { potId: 4, fittedOn: "2026-10-10", replacedOn: "2026-10-30" };
      const results = await Promise.all([
        electrodes.createElectrode(one, createInput(dates)),
        electrodes.createElectrode(two, createInput(other)),
      ]);
      assert.deepEqual(results.map((it) => it.code ?? it.status).sort(), ["created", "electrode_overlap"]);
      assert.equal(await one.electrode.count({ where: { potId: 4 } }), 1);
      await one.electrode.deleteMany({ where: { potId: 4 } });
    }
  });

  test("Postgres: a second writer waits for the pot lock", async () => {
    let settled = false;
    let waiting;
    await two.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "pots" WHERE "id" = 5 FOR NO KEY UPDATE`;
      waiting = electrodes
        .createElectrode(one, createInput({ potId: 5, replacedOn: "2026-12-05" }))
        .finally(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(settled, false);
      await tx.electrode.create({
        data: {
          id: randomUUID(), potId: 5, position: "A", material: "x", lengthMm: "1", startMassG: "1",
          fittedOn: new Date("2026-12-02"), replacedOn: new Date("2026-12-04"),
        },
      });
    });
    assert.equal((await waiting).code, "electrode_overlap");
  });
}

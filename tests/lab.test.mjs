import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Node strips the types itself, but app code imports siblings without ".ts".
registerHooks({
  resolve(specifier, context, nextResolve) {
    const isBareSibling = /^\.\/[\w-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const lab = await import("../src/lib/experiment/lab.ts");
const { LAB_PARAMETERS, labCreateSchema } = await import("../src/lib/experiment/contracts.ts");

const ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const id = (last) => ID.slice(0, -1) + last;

const row = (change = {}) => ({
  id: ID,
  potId: 2,
  laboratoryName: "Toprak Lab",
  analysisDate: new Date("2026-03-04T00:00:00.000Z"),
  version: 3,
  createdAt: new Date("2026-03-05T10:00:00.000Z"),
  updatedAt: new Date("2026-03-06T10:00:00.000Z"),
  parameters: [],
  asset: null,
  ...change,
});

const stored = (change) => ({
  key: "ph",
  customLabel: null,
  numericValue: null,
  textValue: null,
  unit: null,
  method: "Saturasyon",
  ...change,
});

/** A valid form with the given parameter changes, keyed by parameter. */
function filled(changes = {}, extra = []) {
  const state = lab.labFormState(null);
  return {
    sample: "2",
    laboratoryName: "Toprak Lab",
    analysisDate: "2026-03-04",
    parameters: [
      ...state.parameters.map((item) =>
        changes[item.key] ? { ...item, method: "M", ...changes[item.key] } : item,
      ),
      ...extra,
    ],
  };
}

test("DTO mapping uses plain decimals, ISO dates and no asset bytes", () => {
  const tiny = { toFixed: () => "0.00000001", toString: () => "1e-8" };
  const dto = lab.toLabResultDto(
    row({
      parameters: [stored({ numericValue: tiny, unit: "pH" })],
      asset: { id: id("9"), mime: "PDF", bytes: new Uint8Array(3) },
    }),
  );
  assert.equal(dto.parameters[0].numericValue, "0.00000001");
  assert.equal(dto.analysisDate, "2026-03-04");
  assert.equal(dto.updatedAt, "2026-03-06T10:00:00.000Z");
  assert.deepEqual(dto.asset, { id: id("9"), mime: "PDF" });
});

test("cursor round-trips and malformed cursors mean the first page", () => {
  const cursor = { analysisDate: "2026-03-04", id: ID };
  assert.deepEqual(lab.parseCursor(lab.formatCursor(cursor)), cursor);
  const rejected = [undefined, "", ["a"], ID, `2026-02-30_${ID}`, `2026-03-04_${ID}x`, "2026-03-04_1"];
  for (const value of rejected) assert.equal(lab.parseCursor(value), null, String(value));
});

test("a page has a next cursor only when an extra row exists", () => {
  const rows = ["3", "2", "1"].map((last) => lab.toLabResultDto(row({ id: id(last) })));
  const first = lab.toLabPage(rows, 2);
  assert.deepEqual(first.items.map((item) => item.id), [id("3"), id("2")]);
  assert.equal(first.nextCursor, `2026-03-04_${id("2")}`);
  assert.equal(lab.toLabPage(rows, 3).nextCursor, null);
  assert.deepEqual(lab.toLabPage([], 3), { items: [], nextCursor: null });
});

test("list filter keeps the common sample apart from all samples", () => {
  assert.deepEqual(lab.labListWhere(null, null), {});
  assert.deepEqual(lab.labListWhere("common", null), { potId: null });
  const analysisDate = new Date("2026-03-04T00:00:00.000Z");
  assert.deepEqual(lab.labListWhere("4", { analysisDate: "2026-03-04", id: ID }), {
    potId: 4,
    OR: [{ analysisDate: { lt: analysisDate } }, { analysisDate, id: { lt: ID } }],
  });
  assert.equal(lab.parseSample("7"), null);
  assert.equal(lab.sampleOf(null), "common");
  assert.equal(lab.labListHref("common", "x"), "/lab-results?sample=common&after=x");
});

test("tables list only measured parameters and append custom ones", () => {
  const groups = lab.labTableGroups([
    stored({ key: "custom:b", customLabel: "Bor", textValue: "<0,5" }),
    stored({ numericValue: "7.25", unit: "pH" }),
    stored({ key: "sand", numericValue: "40", unit: "%" }),
  ]);
  // Only the main group has measurements, so the other standard groups are left out.
  assert.deepEqual(
    groups.map((group) => group.rows.map((item) => item.key)),
    [["sand", "ph"], ["custom:b"]],
  );
  assert.deepEqual(groups[0].rows[1].measured, { value: "7,25", unit: "pH", method: "Saturasyon" });
  assert.equal(groups[1].title, "Özel parametreler");
  assert.equal(groups[1].rows[0].label, "Bor");
  assert.equal(groups[1].rows[0].measured.value, "<0,5");
  assert.deepEqual(lab.labTableGroups([]), []);
});

test("what the laboratory reports comes first and nothing was removed", () => {
  const main = ["texture_class", "sand", "silt", "clay", "organic_matter", "ph", "ec", "lime"];
  const others = [
    "organic_carbon", "salinity", "n", "p", "k", "ca", "mg", "fe", "cu", "zn", "mn",
    "field_capacity", "wilting_point", "bulk_density",
  ];
  const measured = LAB_PARAMETERS.map(({ key }) => stored({ key, numericValue: "1" }));
  const groups = lab.labTableGroups(measured.reverse());
  assert.deepEqual(groups[0].rows.map((item) => item.key), main);
  assert.deepEqual(groups.slice(1).flatMap((group) => group.rows.map((item) => item.key)), others);
  assert.deepEqual(lab.labFormState(null).parameters.map((item) => item.key), [...main, ...others]);
});

test("the other parameters open for their own values and errors only", () => {
  assert.equal(lab.hasOtherLabValues(filled()), false);
  assert.equal(lab.hasOtherLabValues(filled({ sand: { value: "40" } })), false);
  assert.equal(lab.hasOtherLabValues(filled({ k: { value: "5" } })), true);
  assert.equal(lab.hasOtherLabValues(filled({}, [lab.newCustomParameter()])), true);

  assert.equal(lab.hasOtherLabErrors({ form: "x", sample: "x", "ec.value": "x" }), false);
  assert.equal(lab.hasOtherLabErrors({ "k.method": "x" }), true);
  assert.equal(lab.hasOtherLabErrors({ "custom:a.label": "x" }), true);
});

test("the texture note needs all three percentages and never blocks saving", () => {
  const texture = (sand, silt, clay, change = {}) =>
    filled({ sand: { value: sand }, silt: { value: silt }, clay: { value: clay, ...change } });
  assert.equal(lab.textureSumOff(texture("40", "30", "20")), 90);
  assert.equal(lab.textureSumOff(texture("40,5", "30,2", "35")), 105.7);
  for (const values of [["40", "30", "30"], ["33,3", "33,3", "33,3"], ["33", "33", "33"]]) {
    assert.equal(lab.textureSumOff(texture(...values)), null);
  }
  assert.equal(lab.textureSumOff(texture("40", "30", "")), null);
  assert.equal(lab.textureSumOff(texture("40", "30", "<5")), null);
  assert.equal(lab.textureSumOff(texture("40", "30", "20", { unit: "g/kg" })), null);
  assert.deepEqual(lab.validateLabForm(texture("40", "30", "20"), false).errors, {});
});

test("form values become a payload the server schema accepts", () => {
  const custom = { ...lab.newCustomParameter("ICP"), label: "Bor", value: "-1,5", unit: "mg/kg" };
  const state = filled(
    { ph: { value: " 7,25 " }, p: { value: "<0,5" }, texture_class: { value: "Killi tın" } },
    [custom, lab.newCustomParameter("M")],
  );
  const { fields, errors } = lab.validateLabForm(state, false);
  assert.deepEqual(errors, {});

  const parsed = labCreateSchema.parse({ id: ID, ...fields });
  assert.equal(parsed.potId, 2);
  assert.deepEqual(
    parsed.parameters.map((item) => [item.key, item.numericValue, item.textValue]),
    [
      ["texture_class", null, "Killi tın"],
      ["ph", "7.25", null],
      ["p", null, "<0,5"],
      [custom.key, "-1.5", null],
    ],
  );
  assert.equal(parsed.parameters.at(-1).customLabel, "Bor");
});

test("mistyped numbers are reported instead of stored as text", () => {
  for (const value of ["7,2o", "1.234,5", "1 234", "-3", ","]) {
    const { errors } = lab.validateLabForm(filled({ ec: { value } }), false);
    assert.ok(errors["ec.value"], value);
  }
});

test("errors land on the form field they belong to", () => {
  const custom = { ...lab.newCustomParameter(), value: "5", unit: "mg", method: "M" };
  const nameless = lab.validateLabForm(filled({}, [custom]), false);
  assert.ok(nameless.errors[`${custom.key}.label`]);

  const noMethod = lab.validateLabForm(filled({ k: { value: "5", method: "" } }), false);
  assert.ok(noMethod.errors["k.method"]);

  const named = { ...lab.newCustomParameter("M"), label: "Bor" };
  assert.ok(lab.validateLabForm(filled({}, [named]), false).errors[`${named.key}.value`]);

  const blank = lab.validateLabForm(lab.labFormState(null), true).errors;
  assert.deepEqual(Object.keys(blank).sort(), ["analysisDate", "laboratoryName", "sample"]);

  assert.deepEqual(lab.toFormErrors({ "parameters.9.unit": "x", file: "y" }, []), {
    form: "x",
    file: "y",
  });
});

test("a result needs a parameter or a PDF", () => {
  assert.equal(lab.validateLabForm(filled(), false).errors.form, lab.EMPTY_LAB_MESSAGE);
  assert.deepEqual(lab.validateLabForm(filled(), true).errors, {});
});

test("untouched measurements keep their stored type and exact value", () => {
  const dto = lab.toLabResultDto(
    row({
      parameters: [
        stored({ textValue: "07", unit: "pH" }),
        stored({ key: "ec", numericValue: { toFixed: () => "0.00000001" }, unit: "dS/m" }),
        stored({ key: "p", textValue: "5-10", unit: "mg/kg" }),
        stored({ key: "custom:b", customLabel: "Bor", textValue: "1,50" }),
      ],
    }),
  );
  const parse = (state) => {
    const { fields, errors } = lab.validateLabForm(state, false);
    assert.deepEqual(errors, {});
    return labCreateSchema.parse({ id: ID, ...fields }).parameters;
  };
  const state = lab.labFormState(dto);
  const change = (key, values) => ({
    ...state,
    parameters: state.parameters.map((item) => (item.key === key ? { ...item, ...values } : item)),
  });

  assert.deepEqual(parse({ ...state, laboratoryName: "Yeni Lab" }), dto.parameters);
  // A new method leaves the value alone; a new value is read again.
  const method = parse(change("ph", { method: "1:2,5" }))[0];
  assert.deepEqual([method.textValue, method.numericValue], ["07", null]);
  const value = parse(change("ph", { value: "7,4" }))[0];
  assert.deepEqual([value.textValue, value.numericValue], [null, "7.4"]);
});

test("labels use the editable pot number while keys stay fixed ids", () => {
  const labels = lab.sampleLabels([
    { id: 2, number: 17, name: null },
    { id: 1, number: 4, name: "Fesleğen" },
  ]);
  assert.equal(labels["2"], "Saksı 17");
  assert.equal(labels["1"], "Saksı 4 · Fesleğen");
  assert.equal(labels["3"], "Elektrot kanalı 3");
  assert.equal(labels.common, "Ortak numune");
});

test("only network errors and server failures leave a save unknown", () => {
  const outcome = (status, code = "x") => lab.failureOutcome({ status, code });
  for (const status of [0, 408, 500, 502, 503, 504]) assert.equal(outcome(status), "unknown");
  for (const status of [400, 409, 413, 415, 422]) assert.equal(outcome(status), "rejected");
  for (const status of [401, 403, 429]) assert.equal(outcome(status), "blocked");
  assert.equal(outcome(503, "editor_unavailable"), "blocked");
});

/** A create as the form builds it. */
function createRequest(state, file = null) {
  const fields = lab.labFormFields(state);
  return (requestId) => ({
    id: requestId,
    metadata: JSON.stringify({ ...fields, id: requestId }),
    file,
    state,
    parameters: fields.parameters,
  });
}

function settle(held, request, status, editing = false) {
  const outcome = status < 300 && status > 0 ? "saved" : lab.failureOutcome({ status, code: "x" });
  return lab.settleLabCreate(held, request, { editing, outcome });
}

test("a lost create is resent unchanged after closing and reopening the form", () => {
  const file = new File(["%PDF-"], "rapor.pdf");
  const sent = createRequest(filled({ ph: { value: "7,2" } }), file)(id("1"));
  for (const status of [0, 408, 503]) assert.equal(settle(null, sent, status), sent);
  assert.equal(lab.describeLabRequest(sent), "Toprak Lab, 4 Mart 2026");

  // The reopened form starts from the held state and file, with a fresh id at hand.
  const reopened = lab.planLabCreate(sent, id("2"), createRequest(sent.state, sent.file));
  assert.equal(reopened.action, "send");
  assert.equal(reopened.request, sent);

  // Any difference, a missing PDF included, needs the user's decision.
  const changed = { ...sent.state, laboratoryName: "Başka Lab" };
  assert.equal(lab.planLabCreate(sent, id("2"), createRequest(changed, file)).action, "ask");
  assert.equal(lab.planLabCreate(sent, id("2"), createRequest(sent.state)).action, "ask");
});

test("only a definitive answer resolves a lost create", () => {
  const sent = createRequest(filled({ ph: { value: "7,2" } }))(id("1"));
  for (const status of [200, 201, 400, 409, 413, 415, 422]) {
    assert.equal(settle(sent, sent, status), null, String(status));
  }
  for (const status of [0, 401, 403, 408, 429, 500]) {
    assert.equal(settle(sent, sent, status), sent, String(status));
  }
});

test("a chosen new record replaces the lost create and gets its own id", () => {
  const draft = createRequest(filled({ ph: { value: "7,2" } }));
  const plan = lab.planLabCreate(null, id("2"), draft);
  assert.equal(plan.action, "send");
  assert.equal(plan.request.id, id("2"));
  assert.equal(settle(null, plan.request, 201), null);
  assert.equal(settle(null, plan.request, 401), null);
  assert.equal(settle(null, plan.request, 0), plan.request);
});

test("saving another record leaves the lost create alone", () => {
  const draft = createRequest(filled({ ph: { value: "7,2" } }));
  const sent = draft(id("1"));
  for (const status of [0, 200, 404, 408, 409, 422, 500]) {
    assert.equal(settle(sent, draft(id("3")), status, true), sent, String(status));
    assert.equal(settle(null, draft(id("3")), status, true), null, String(status));
  }
});

test("editing round-trips stored values, units and custom keys", () => {
  const dto = lab.toLabResultDto(
    row({
      potId: null,
      parameters: [
        stored({ key: "ec", numericValue: { toFixed: () => "0.5" }, unit: "mS/cm" }),
        stored({ key: "custom:old", customLabel: "Bor", textValue: "eser" }),
      ],
    }),
  );
  const state = lab.labFormState(dto);
  assert.equal(state.sample, "common");
  assert.equal(state.parameters.find((item) => item.key === "ec").value, "0,5");

  const { fields, errors } = lab.validateLabForm(state, false);
  assert.deepEqual(errors, {});
  const parsed = labCreateSchema.parse({ id: ID, ...fields });
  assert.equal(parsed.potId, null);
  assert.deepEqual(parsed.parameters, dto.parameters);
});

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    const isBareSibling = /^\.\/[\w-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const ai = await import("../src/lib/experiment/interpretation.ts");

const value = (key, numericValue, textValue = null, unit = "%") => ({
  key,
  customLabel: null,
  numericValue,
  textValue,
  unit,
});
const PARAMETERS = [
  value("ph", "7.23", null, "pH"),
  value("texture_class", null, "Tın (L)", null),
  value("organic_matter", null, "≥10,34"),
  value("n", "0.4"),
];
const GOOD = [
  "Toprak tın bünyelidir.",
  "pH değeri 7,23 ile nötre yakındır.",
  "Organik madde en az %10,34 düzeyindedir.",
  "Bu düzey yüksektir.",
];

test("only the agreed values reach the model, in a fixed order", () => {
  const input = ai.interpretationInput(PARAMETERS);
  assert.deepEqual(input.map((item) => item.deger), ["Tın (L)", "7,23", "≥10,34"]);
  assert.deepEqual(ai.interpretationInput([...PARAMETERS].reverse()), input);
  assert.equal(ai.interpretationInput([value("n", "0.4")]), null);
});

test("answers with invented numbers, advice or a wrong length are rejected", () => {
  const input = ai.interpretationInput(PARAMETERS);
  const check = (sentences) => ai.checkInterpretation({ sentences }, input);
  assert.equal(check(GOOD), GOOD.join(" "));
  assert.equal(check(GOOD.slice(1)), null);
  assert.equal(check([...GOOD, "Kireç %18 düzeyindedir."]), null);
  assert.equal(check([...GOOD, "Bitki gelişimi için uygundur."]), null);
  assert.equal(check([...GOOD, "GÜBRE gerekmez."]), null);
  assert.equal(check([...GOOD, "Organik madde 10,34 % olarak ölçülmüştür."]), null);
  assert.equal(ai.checkInterpretation(null, input), null);
});

test("a draft or a text for older values is never public", () => {
  const inputHash = ai.interpretationHash(ai.interpretationInput(PARAMETERS));
  const stored = { inputHash, text: "x", publishedAt: new Date() };
  assert.equal(ai.publicInterpretation(PARAMETERS, stored), "x");
  assert.equal(ai.publicInterpretation(PARAMETERS, { ...stored, publishedAt: null }), null);
  assert.equal(ai.publicInterpretation([value("ph", "6.1", null, "pH")], stored), null);
  assert.equal(ai.publicInterpretation(PARAMETERS, null), null);
});

function fakePrisma({ approved = false } = {}) {
  const db = {
    ph: "7.23",
    stored: null,
    labResult: {
      findUnique: async () => ({
        parameters: [{ ...value("ph", null, null, "pH"), numericValue: { toFixed: () => db.ph } }],
        interpretation: db.stored,
      }),
    },
    labInterpretation: {
      findFirst: async () => (approved ? { labResultId: "other" } : null),
      upsert: async ({ create }) => (db.stored = create),
    },
    $queryRaw: async () => [],
    $transaction: (run) => run(db),
  };
  return db;
}

test("the text is generated once; the first waits for approval, later ones go live", async () => {
  const db = fakePrisma();
  let calls = 0;
  const generate = async () => `metin ${++calls}`;
  assert.equal(await ai.refreshInterpretation(db, "id", generate), "stored");
  assert.equal(db.stored.publishedAt, null);
  assert.equal(await ai.refreshInterpretation(db, "id", generate), "current");
  assert.equal(calls, 1);

  db.ph = "6.5";
  assert.equal(await ai.refreshInterpretation(db, "id", generate), "stored");
  assert.equal(calls, 2);

  const later = fakePrisma({ approved: true });
  await ai.refreshInterpretation(later, "id", generate);
  assert.ok(later.stored.publishedAt instanceof Date);
});

test("a failed call or an edit during the call stores nothing", async () => {
  const db = fakePrisma();
  assert.equal(await ai.refreshInterpretation(db, "id", async () => null), "failed");
  const editDuringCall = async () => {
    db.ph = "5.9";
    return "eski";
  };
  assert.equal(await ai.refreshInterpretation(db, "id", editDuringCall), "outdated");
  assert.equal(db.stored, null);
});

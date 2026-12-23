import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import sharp from "sharp";

// Node strips the types itself, but app code imports siblings without ".ts".
registerHooks({
  resolve(specifier, context, nextResolve) {
    const isBareSibling = /^\.\/[\w-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const lib = "../src/lib/experiment";
const { parseDecimal, isCalendarDate, istanbulToUtc, utcToIstanbulInput } = await import(
  `${lib}/numbers.ts`
);
const { waterDeficitMl } = await import(`${lib}/water-deficit.ts`);
const { detectMime, prepareLabPdf, preparePotImage } = await import(`${lib}/assets.ts`);
const { readJsonBody, readMultipartBody, MAX_FILE_BYTES, MAX_MULTIPART_BYTES } = await import(
  `${lib}/body.ts`
);
const { labParameterSchema, potUpdateSchema, weightCreateSchema } = await import(
  `${lib}/contracts.ts`
);

const GRAMS = { integerDigits: 7, fractionDigits: 2 };
const encode = (text) => new TextEncoder().encode(text);

test("parseDecimal accepts one comma or dot and returns a canonical string", () => {
  assert.equal(parseDecimal("12,5", GRAMS), "12.5");
  assert.equal(parseDecimal(" 12.50 ", GRAMS), "12.5");
  assert.equal(parseDecimal("0012", GRAMS), "12");
  assert.equal(parseDecimal("0,00", GRAMS), "0");
  assert.equal(parseDecimal("9999999,99", GRAMS), "9999999.99");
  assert.equal(parseDecimal("-3,2", { ...GRAMS, allowNegative: true }), "-3.2");
});

test("parseDecimal rejects grouping, extra precision and non-decimal text", () => {
  const rejected = [
    "", " ", ",5", "5,", "1.234,5", "1,234.5", "1 234", "1.234", "10000000",
    "1e3", "NaN", "Infinity", "+1", "-1", "0x10", "١٢",
  ];
  for (const input of rejected) assert.equal(parseDecimal(input, GRAMS), null, input);
});

test("Istanbul wall time converts to UTC in both historic offsets", () => {
  assert.equal(istanbulToUtc("2026-12-23T01:30")?.toISOString(), "2026-12-22T22:30:00.000Z");
  assert.equal(istanbulToUtc("2015-01-15T12:00:05")?.toISOString(), "2015-01-15T10:00:05.000Z");
  assert.equal(utcToIstanbulInput(new Date("2026-12-22T22:30:59.000Z")), "2026-12-23T01:30");
});

test("Istanbul conversion rejects impossible dates and skipped wall times", () => {
  const rejected = [
    "2026-02-30T10:00", "2026-13-01T10:00", "2026-01-01T24:00", "2026-01-01T10:60",
    "2026-01-01", "2026-01-01T10:00Z", "1999-01-01T10:00", "", "2015-03-29T03:30",
  ];
  for (const input of rejected) assert.equal(istanbulToUtc(input), null, input);
  assert.equal(isCalendarDate("2028-02-29"), true);
  assert.equal(isCalendarDate("2026-02-29"), false);
});

test("water deficit is never negative and needs both weights", () => {
  assert.equal(waterDeficitMl("1500.10", "1450.05"), 50.05);
  assert.equal(waterDeficitMl(1000, 1200), 0);
  assert.equal(waterDeficitMl("1000", "0"), 1000);
  assert.equal(waterDeficitMl(null, "1000"), null);
  assert.equal(waterDeficitMl("1000", undefined), null);
});

test("signatures decide the type", () => {
  assert.equal(detectMime(encode("%PDF-1.7\n")), "PDF");
  assert.equal(detectMime(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)), "JPEG");
  assert.equal(
    detectMime(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)),
    "PNG",
  );
  assert.equal(detectMime(encode("RIFF0000WEBPVP8 ")), "WEBP");
  for (const text of ["", "%PDF", "RIFF0000WAVE", "<svg></svg>", "GIF89a", " %PDF-1.7"]) {
    assert.equal(detectMime(encode(text)), null, text);
  }
});

test("owner rules: labs take PDFs, pots take images", async () => {
  const pdf = encode("%PDF-1.7\n");
  assert.equal(prepareLabPdf(pdf).ok, true);
  assert.equal(prepareLabPdf(Uint8Array.of(0xff, 0xd8, 0xff)).status, 415);
  assert.equal((await preparePotImage(pdf)).status, 415);
  assert.equal((await preparePotImage(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).status, 422);
});

test("pot photos are oriented, scaled and stripped of metadata", async () => {
  const photo = await sharp({
    create: { width: 3000, height: 1000, channels: 3, background: "#166534" },
  })
    .withExif({ IFD0: { Copyright: "private" } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();

  const result = await preparePotImage(new Uint8Array(photo));
  assert.equal(result.ok, true);
  assert.equal(result.asset.mime, "WEBP");
  const metadata = await sharp(result.asset.bytes).metadata();
  assert.equal(metadata.height, 2000);
  assert.ok(metadata.width < metadata.height);
  assert.equal(metadata.exif, undefined);
  assert.equal(metadata.orientation, undefined);
});

test("oversized pixel counts are refused", async () => {
  const wide = await sharp({
    create: { width: 10_000, height: 5_001, channels: 3, background: "#fff" },
  })
    .png()
    .toBuffer();
  assert.equal((await preparePotImage(new Uint8Array(wide))).status, 422);
});

test("the byte limit holds while streaming, without or with a false Content-Length", async () => {
  for (const extra of [{}, { "Content-Length": "2" }]) {
    let pulled = 0;
    const body = new ReadableStream({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1_000).fill(0x20));
      },
    });
    const request = new Request("http://test.local", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...extra },
      body,
      duplex: "half",
    });
    assert.equal((await readJsonBody(request, 5_000)).status, 413);
    assert.ok(pulled < 20, `stream was read ${pulled} times`);
  }
});

const post = (body, headers) => new Request("http://test.local", { method: "POST", headers, body });

// Serialized first: a FormData-backed stream in Node throws when it is cancelled.
async function form(parts) {
  const data = new FormData();
  for (const [name, value, fileName] of parts) {
    if (fileName === undefined) data.append(name, value);
    else data.append(name, new Blob([value]), fileName);
  }
  const encoded = new Response(data);
  const contentType = encoded.headers.get("content-type");
  return post(await encoded.arrayBuffer(), { "Content-Type": contentType });
}

test("JSON bodies need the right type and valid JSON", async () => {
  const json = { "Content-Type": "application/json" };
  assert.deepEqual(await readJsonBody(post('{"a":1}', json), 100), { ok: true, value: { a: 1 } });
  assert.equal((await readJsonBody(post("{", json), 100)).status, 400);
  assert.equal((await readJsonBody(post("{}", { "Content-Type": "text/plain" }), 100)).status, 415);
});

test("multipart takes one metadata part and at most one bounded file", async () => {
  const ok = await readMultipartBody(await form([["metadata", '{"a":1}'], ["file", "abc", "x.pdf"]]));
  assert.deepEqual(ok.value.metadata, { a: 1 });
  assert.equal(new TextDecoder().decode(ok.value.file), "abc");
  assert.equal((await readMultipartBody(await form([["metadata", "{}"]]))).value.file, null);

  const full = new Uint8Array(MAX_FILE_BYTES);
  assert.equal((await readMultipartBody(await form([["metadata", "{}"], ["file", full, "x"]]))).ok, true);

  const rejected = [
    [400, [["file", "abc", "x.pdf"]]],
    [400, [["metadata", "{"]]],
    [400, [["metadata", "{}"], ["metadata", "{}"]]],
    [400, [["metadata", "{}"], ["file", "a", "a"], ["file", "b", "b"]]],
    [400, [["metadata", "{}"], ["other", "x"]]],
    [400, [["metadata", "{}"], ["file", "", "empty.pdf"]]],
    [413, [["metadata", "{}"], ["file", new Uint8Array(MAX_FILE_BYTES + 1), "x"]]],
    [413, [["metadata", "{}"], ["file", new Uint8Array(MAX_MULTIPART_BYTES), "x"]]],
  ];
  for (const [status, parts] of rejected) {
    assert.equal((await readMultipartBody(await form(parts))).status, status);
  }
});

test("contracts normalise input and mirror the database rules", () => {
  const weight = weightCreateSchema.parse({
    id: "3F2504E0-4F89-41D3-9A0C-0305E82C3301",
    potId: 1,
    grams: "1450,50",
    measuredAt: "2026-01-02T09:00",
    measuredBy: " Ada ",
    note: "",
  });
  assert.equal(weight.id, "3f2504e0-4f89-41d3-9a0c-0305e82c3301");
  assert.equal(weight.grams, "1450.5");
  assert.equal(weight.measuredAt, "2026-01-02T06:00:00.000Z");
  assert.equal(weight.measuredBy, "Ada");
  assert.equal(weight.note, null);
  assert.equal(weightCreateSchema.safeParse({ ...weight, grams: "0" }).success, false);

  assert.equal(weightCreateSchema.safeParse({ ...weight, measuredBy: "A\0da" }).success, false);
  assert.equal(weightCreateSchema.safeParse({ ...weight, note: "a\0b" }).success, false);

  const accepts = (value) => labParameterSchema.safeParse({ method: "Saturasyon", ...value }).success;
  assert.equal(accepts({ key: "ph", numericValue: "7,2", unit: "pH" }), true);
  assert.equal(accepts({ key: "p", textValue: "<0,5" }), true);
  assert.equal(accepts({ key: "custom:b", customLabel: "Bor", numericValue: "1", unit: "mg/kg" }), true);
  assert.equal(accepts({ key: "ph", numericValue: "7,2" }), false);
  assert.equal(accepts({ key: "ph", numericValue: "7", textValue: "7", unit: "pH" }), false);
  assert.equal(accepts({ key: "ph" }), false);
  assert.equal(accepts({ key: "custom:b", textValue: "var" }), false);
  assert.equal(accepts({ key: "unknown", textValue: "var" }), false);

  const moisture = (targetMoistureMinPct, targetMoistureMaxPct) =>
    potUpdateSchema.safeParse({
      expectedVersion: 1,
      number: 1,
      moistureGroup: null,
      targetMoistureMinPct,
      targetMoistureMaxPct,
    }).success;
  assert.equal(moisture("40", "60"), true);
  assert.equal(moisture("", ""), true);
  assert.equal(moisture("40", ""), false);
  assert.equal(moisture("60", "40"), false);
  assert.equal(moisture("60", "100,01"), false);
});

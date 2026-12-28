import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import zlib from "node:zlib";

// The database and view mode are stubs: nothing here connects.
const src = new URL("../src/", import.meta.url);
const stubs = {
  "server-only": "",
  "next/server": "export const connection = async () => {};",
  "@/lib/db": "export const prisma = globalThis.__reportTest.db;",
  "@/lib/view-mode": "export const resolveViewMode = async () => globalThis.__reportTest.mode;",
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

/** Fails on every query unless a test replaces it. */
const handler = {
  get(target, key) {
    if (key in target) return target[key];
    return new Proxy({}, { get: () => async () => { throw new Error("unexpected query"); } });
  },
};
const state = { mode: "live", tables: {} };
const tx = new Proxy({}, { get: (_, key) => handler.get(state.tables, key) });
state.tables.$executeRawUnsafe = async () => 0;
state.tables.$transaction = (run) => run(tx);
globalThis.__reportTest = { db: tx, get mode() { return state.mode; } };

const { parseReportPeriod, parseRawRange, RAW_MAX_ROWS } = await import("../src/lib/reports/period.ts");
const { encodeReportCsv } = await import("../src/lib/reports/csv.ts");
const { encodeReportXlsx } = await import("../src/lib/reports/xlsx.ts");
const { crc32 } = await import("../src/lib/reports/zip.ts");
const { loadReport } = await import("../src/lib/reports/load.ts");
const { GET: getReport } = await import("../src/app/api/reports/route.ts");
const { GET: getRaw } = await import("../src/app/api/reports/raw/route.ts");

const now = new Date("2026-12-24T21:30:00Z"); // 25 December, 00:30 in Istanbul.

test("days and weeks follow the Istanbul calendar", () => {
  const today = parseReportPeriod({}, now);
  assert.deepEqual(
    [today.kind, today.firstDay, today.start.toISOString(), today.end.toISOString(), today.finished],
    ["day", "2026-12-25", "2026-12-24T21:00:00.000Z", "2026-12-25T21:00:00.000Z", false],
  );
  assert.equal(parseReportPeriod({ gun: "2026-12-24" }, now).finished, true);
  for (const gun of ["2026-12-21", "2026-12-24", "2026-12-27"]) {
    const week = parseReportPeriod({ tur: "haftalik", gun }, now);
    assert.deepEqual([week.firstDay, week.lastDay, week.finished], ["2026-12-21", "2026-12-27", false]);
    assert.equal(week.end - week.start, 7 * 86_400_000);
  }
  for (const query of [{ tur: "aylik" }, { gun: "2026-02-30" }, { gun: "2026-12-26" }, { gun: ["a"] }]) {
    assert.ok(parseReportPeriod(query, now).error, JSON.stringify(query));
  }
});

test("raw ranges are refused, not cut", () => {
  const range = parseRawRange("2026-12-24T10:00", "2026-12-24T11:00");
  assert.equal(range.start.toISOString(), "2026-12-24T07:00:00.000Z");
  assert.match(parseRawRange("2026-12-23T10:00", "2026-12-24T10:01").error, /en fazla 24 saat/);
  for (const [from, to] of [[null, null], ["x", "y"], ["2026-12-24T11:00", "2026-12-24T11:00"]]) {
    assert.ok(parseRawRange(from, to).error);
  }
});

const time = new Date("2026-12-23T21:00:09Z");
const section = {
  key: "deneme",
  title: "Şablon: a/b [1] çok çok uzun bir bölüm adı",
  source: "Manuel",
  columns: ["Zaman", "Gün", "Değer", "Metin"],
  data: {
    rows: [
      [{ time }, { day: "2026-12-24" }, -0.12345678, '=HYPERLINK("x";"ğ")'],
      [null, null, 0, "a<b> & _x0041_ \u0001\uD800 son\nsatır"],
    ],
    limit: { count: 2, of: "kayıt" },
  },
};

test("CSV keeps the source, all decimals and Istanbul times, and defuses formulas", () => {
  assert.equal(
    encodeReportCsv(section).split("\r\n")[1],
    `Manuel;2026-12-24 00:00:09;2026-12-24;-0,12345678;"'=HYPERLINK(""x"";""ğ"")"`,
  );
  assert.ok(encodeReportCsv(section).startsWith("\uFEFFKaynak;Zaman;"));
});

/** Reads a ZIP from its central directory and checks sizes and CRCs. */
function unzip(file) {
  const end = file.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  const files = {};
  let at = file.readUInt32LE(end + 16);
  for (let left = file.readUInt16LE(end + 10); left > 0; left -= 1) {
    const [packed, size, nameLength] = [20, 24].map((o) => file.readUInt32LE(at + o)).concat(file.readUInt16LE(at + 28));
    const name = file.toString("latin1", at + 46, at + 46 + nameLength);
    const start = file.readUInt32LE(at + 42) + 30 + nameLength;
    const data = zlib.inflateRawSync(file.subarray(start, start + packed));
    assert.equal(data.length, size);
    assert.equal(crc32(data), file.readUInt32LE(at + 16));
    files[name] = data.toString("utf8");
    at += 46 + nameLength;
  }
  assert.equal(at, end);
  return files;
}

test("the CRC matches the published check value", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
});

test("the workbook has typed cells, no formulas and safe text", () => {
  const period = parseReportPeriod({ gun: "2026-12-25" }, now);
  const files = unzip(encodeReportXlsx({ period, createdAt: now, sections: [section] }));
  const sheet = files["xl/worksheets/sheet2.xml"];
  // 2026-12-24 is day 46380 in Excel.
  assert.match(sheet, /<c r="B2" s="2"><v>46380\.0001\d*<\/v>/);
  assert.match(sheet, /<c r="C2" s="3"><v>46380<\/v>/);
  assert.match(sheet, /<c r="D2"><v>-0\.12345678<\/v>/);
  assert.match(sheet, /t="inlineStr"><is><t xml:space="preserve">=HYPERLINK\(&quot;x&quot;/);
  assert.match(sheet, /a&lt;b&gt; &amp; _x005F_x0041_ {2}son\nsatır/);
  assert.doesNotMatch(sheet, /<f>/);
  assert.match(files["xl/workbook.xml"], /name="Şablon  a b  1  çok çok uzun bi"/);
  assert.match(files["xl/worksheets/sheet1.xml"], /Dönem henüz bitmedi/);
  assert.match(files["xl/worksheets/sheet1.xml"], /yalnızca en yeni 2 kayıt/);
});

const pots = { findMany: async () => [{ id: 1, number: 4, name: "Fesleğen" }] };
const quiet = async (run) => {
  const { error } = console;
  console.error = () => {};
  try {
    return await run();
  } finally {
    console.error = error;
  }
};
const get = (route, query) => route(new Request(`http://localhost/api?${query}`));

test("long lists are capped visibly and a failed section is not an empty one", async () => {
  const row = { potId: 1, grams: { toFixed: () => "980.5" }, measuredAt: time, measuredBy: "Ekip", note: null };
  Object.assign(state.tables, {
    pot: pots,
    weightEntry: { findMany: async ({ take }) => Array.from({ length: take }, () => row) },
  });
  const period = parseReportPeriod({ gun: "2026-12-24" }, now);
  const report = await quiet(() => loadReport(tx, period, now));
  assert.ok(report.sections.every(({ source }) => ["Cihaz", "Manuel", "Hesaplanan"].includes(source)));
  const { data } = report.sections.find(({ key }) => key === "tartimlar");
  assert.equal(data.rows.length, 500);
  assert.deepEqual(data.rows[0], [{ time }, "Saksı 4 · Fesleğen", 980.5, "Ekip", null]);
  assert.deepEqual(data.limit, { count: 500, of: "tartım" });
  assert.equal(report.sections.find(({ key }) => key === "sulamalar").data, null);

  const csv = await get(getReport, "gun=2026-12-24&bolum=tartimlar");
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("Content-Disposition"), /gunluk-rapor-2026-12-24-tartimlar-en-yeni-500\.csv/);
  // One unreadable part refuses the whole workbook.
  assert.equal((await quiet(() => get(getReport, "gun=2026-12-24"))).status, 503);
  assert.equal((await quiet(() => get(getReport, "gun=2026-12-24&bolum=sulamalar"))).status, 503);
  assert.equal((await get(getReport, "gun=2026-12-24&bolum=yok")).status, 400);
  assert.equal((await get(getReport, "gun=x")).status, 400);
});

test("0 mV has its own column and an unread channel has no average", async () => {
  Object.assign(state.tables, {
    pot: pots,
    $queryRaw: async (strings) => {
      const sql = strings.join("?");
      for (const channel of [1, 2, 3, 4, 5, 6]) {
        assert.ok(sql.includes(`NULLIF("electrodeMv"[${channel}], 0), "electrodeMv"[${channel}] = 0`));
      }
      return [
        { position: 0, n: 3, zeros: 0, mean: 0, low: 0, high: 0, sd: 0 },
        { position: 4, n: 2, zeros: 1, mean: 200, low: 100, high: 300, sd: 141.42136 },
        { position: 5, n: 0, zeros: 3, mean: null, low: null, high: null, sd: null },
      ];
    },
  });
  const period = parseReportPeriod({ gun: "2026-12-24" }, now);
  const { rows } = (await loadReport(tx, period, now, "sensor-ozeti")).sections[0].data;
  assert.deepEqual(rows[0].slice(2), [3, null, 0, 0, 0, 0]);
  assert.deepEqual(rows[4].slice(2), [2, 1, 200, 100, 300, 141.4214]);
  assert.deepEqual(rows[5].slice(2), [0, 3, null, null, null, null]);
  delete state.tables.$queryRaw;
});

test("the mass-loss cap counts only electrodes with an end weight", async () => {
  const decimal = (text) => ({ toFixed: () => text });
  const electrode = (endMassG) => ({
    potId: 1, position: "A", material: "Bakır", lengthMm: decimal("50"), startMassG: decimal("5.3"),
    endMassG, fittedOn: new Date("2026-12-01"), replacedOn: new Date("2026-12-24"), assets: [],
  });
  state.tables.electrode = {
    findMany: async () => [...Array(500).fill(electrode(null)), electrode(decimal("5.1"))],
  };
  const period = parseReportPeriod({ gun: "2026-12-24" }, now);
  const { data } = (await loadReport(tx, period, now, "elektrot-kutle-kaybi")).sections[0];
  assert.deepEqual([data.rows.length, data.rows[0][4], data.limit], [1, 0.2, null]);
});

test("raw rows keep every value and too many rows are refused", async () => {
  const row = {
    id: 7n, deviceId: "esp32-main", sampleId: "-s1", recordedAt: time, soilTempC: 20.0625,
    soilMoisture: null, airTempC: 0, airHumidity: 41.5, electrodeMv: [1.5, 0, 3, 4, 5],
  };
  let rows = [row];
  state.tables.reading = { findMany: async () => rows };
  const query = "from=2026-12-24T00:00&to=2026-12-24T01:00";
  assert.equal(
    (await (await get(getRaw, query)).text()).split("\r\n")[1],
    "Cihaz;7;esp32-main;'-s1;2026-12-24 00:00:09;2026-12-23T21:00:09.000Z;20,0625;;0;41,5;1,5;0;3;4;5;",
  );
  rows = Array(RAW_MAX_ROWS + 1).fill(row);
  const refused = await get(getRaw, query);
  assert.equal(refused.status, 413);
  assert.match((await refused.json()).message, /20\.000/);
  assert.equal((await get(getRaw, "from=2026-12-24T00:00&to=2026-12-25T01:00")).status, 400);
  delete state.tables.reading;
  assert.equal((await quiet(() => get(getRaw, query))).status, 503);
});

test("reports ignore the view mode, and raw data in demo view never reaches the database", async () => {
  state.mode = "demo";
  state.tables.pot = pots;
  state.tables.weightEntry = { findMany: async () => [] };
  const report = await get(getReport, "gun=2026-12-24&bolum=tartimlar");
  assert.equal(report.status, 200);
  assert.match(report.headers.get("Content-Disposition"), /gunluk-rapor-2026-12-24-tartimlar\.csv/);

  state.tables.reading = { findMany: () => assert.fail("queried in demo view") };
  assert.equal((await get(getRaw, "from=2026-12-24T00:00&to=2026-12-24T01:00")).status, 409);
});

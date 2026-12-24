import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// The database module is a stub: no test in this file can open a connection.
const src = new URL("../src/", import.meta.url);
const stubs = {
  "server-only": "",
  "@/lib/db": "export const prisma = globalThis.__analysisTestPrisma;",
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

const { csvNumber, csvText, toCsv } = await import("../src/lib/analysis/csv.ts");
const {
  MAX_BUCKETS,
  RANGE_PRESETS,
  bucketMinutesFor,
  fromIstanbulInput,
  parseAnalysisRange,
  toIstanbulInput,
  toIstanbulText,
} = await import("../src/lib/analysis/range.ts");
const { describe, linearFit, meanOf } = await import("../src/lib/analysis/stats.ts");
const { dailyWaterLoss, orderWeighIns, pairWeightsWithVoltage, weighInWindows } = await import(
  "../src/lib/analysis/weights.ts"
);
const { compareWaterings, selectWaterings, wateringWindows } = await import(
  "../src/lib/analysis/waterings.ts"
);
const { groupMeans, summarizeSeries } = await import("../src/lib/analysis/series.ts");
const { createResultCache } = await import("../src/lib/analysis/cache.ts");
const { MAX_WATERINGS, MAX_WEIGH_INS, loadAnalysis } = await import("../src/lib/analysis/data.ts");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test("descriptive statistics match hand-computed values", () => {
  // Mean 5, squared deviations 32, sample variance 32 / 7.
  const stats = describe([2, 4, 4, 4, 5, 5, 7, 9]);
  assert.deepEqual([stats.n, stats.mean, stats.min, stats.max], [8, 5, 2, 9]);
  near(stats.sd, Math.sqrt(32 / 7));
});

test("missing values are ignored and zero is kept", () => {
  assert.deepEqual(describe([null, 0, Number.NaN, 1, undefined, 2, Infinity]), {
    n: 3,
    mean: 1,
    min: 0,
    max: 2,
    sd: 1,
  });
  assert.equal(meanOf([null, 0, 4]), 2);
  assert.equal(meanOf([null, undefined]), null);
});

test("too few values give null, never NaN", () => {
  const nothing = { mean: null, min: null, max: null, sd: null };
  assert.deepEqual(describe([]), { n: 0, ...nothing });
  assert.deepEqual(describe([1]), { n: 1, ...nothing });
  assert.deepEqual(describe([1, 2]), { n: 2, ...nothing });
});

test("a constant series has a standard deviation of exactly 0", () => {
  assert.equal(describe([5, 5]).sd, 0);
  // 0.1 + 0.1 + 0.1 does not round-trip, so a naive variance is not zero here.
  assert.deepEqual(describe([0.1, 0.1, 0.1]), { n: 3, mean: 0.1, min: 0.1, max: 0.1, sd: 0 });
});

test("regression matches hand-computed values", () => {
  // Means 3 and 4; sxx 10, syy 6, sxy 6.
  const { n, fit } = linearFit([[1, 2], [2, 4], [3, 5], [4, 4], [5, 5]]);
  assert.equal(n, 5);
  near(fit.slope, 0.6);
  near(fit.intercept, 2.2);
  near(fit.r2, 0.6);
  near(fit.r, Math.sqrt(0.6));

  const falling = linearFit([[0, 10], [1, 8], [2, 6]]).fit;
  assert.deepEqual([falling.slope, falling.intercept, falling.r], [-2, 10, -1]);
});

test("degenerate regressions give no fit", () => {
  assert.deepEqual(linearFit([]), { n: 0, fit: null });
  assert.deepEqual(linearFit([[1, 1], [2, 2]]), { n: 2, fit: null });
  assert.deepEqual(linearFit([[1, 1], [1, 2], [1, 3]]), { n: 3, fit: null });
  assert.deepEqual(linearFit([[1, 5], [2, 5], [3, 5]]), { n: 3, fit: null });
  assert.deepEqual(linearFit([[1, 1], [2, null], [Number.NaN, 3], [4, 4]]), { n: 2, fit: null });
});

test("Istanbul midnight belongs to the previous UTC day", () => {
  const midnight = Date.parse("2026-12-22T21:00:00Z");
  assert.equal(fromIstanbulInput("2026-12-23T00:00"), midnight);
  assert.equal(toIstanbulInput(midnight), "2026-12-23T00:00");
  assert.equal(toIstanbulInput(midnight - MINUTE), "2026-12-22T23:59");
  assert.equal(toIstanbulText(midnight + 9_000), "2026-12-23 00:00:09");
  // No daylight saving any more: summer has the same offset.
  assert.equal(fromIstanbulInput("2026-07-01T00:00"), Date.parse("2026-06-30T21:00:00Z"));
});

test("historic daylight saving changes are handled", () => {
  assert.equal(fromIstanbulInput("2015-01-15T12:00"), Date.parse("2015-01-15T10:00:00Z"));
  // 29 March 2015: 03:00 jumped to 04:00.
  assert.equal(fromIstanbulInput("2015-03-29T03:30"), null);
  assert.equal(fromIstanbulInput("2015-03-29T04:00"), Date.parse("2015-03-29T01:00:00Z"));
  // 8 November 2015: 03:30 happened twice; the earlier one is used.
  assert.equal(fromIstanbulInput("2015-11-08T03:30"), Date.parse("2015-11-08T00:30:00Z"));
});

test("impossible or malformed local times are refused", () => {
  for (const text of ["", "2026-02-30T10:00", "2026-12-23T24:00", "2026-12-23", "2026-12-23T10:00Z"]) {
    assert.equal(fromIstanbulInput(text), null, text);
  }
});

const now = Date.parse("2026-12-23T12:00:00Z");

test("range parsing accepts presets and custom ranges", () => {
  assert.deepEqual(parseAnalysisRange({}, now), {
    from: now - DAY,
    to: now,
    preset: "24h",
    error: null,
  });
  assert.equal(parseAnalysisRange({ range: "7d" }, now).from, now - 7 * DAY);
  assert.deepEqual(parseAnalysisRange({ from: "2026-12-22T00:00", to: "2026-12-23T00:00" }, now), {
    from: Date.parse("2026-12-21T21:00:00Z"),
    to: Date.parse("2026-12-22T21:00:00Z"),
    preset: null,
    error: null,
  });
  // A future end stops at the present.
  assert.equal(parseAnalysisRange({ from: "2026-12-23T00:00", to: "2027-06-01T00:00" }, now).to, now);
});

test("bad ranges fall back to the default with an explanation", () => {
  const bad = [
    { range: "999d" },
    { range: ["7d", "24h"] },
    { from: "2026-12-22T00:00" },
    { from: ["2026-12-22T00:00", "x"], to: "2026-12-23T00:00" },
    { from: "2026-12-23T00:00", to: "2026-12-22T00:00" },
    { from: "2026-12-22T00:00", to: "2026-12-22T00:00" },
    { from: "2027-01-01T00:00", to: "2027-01-02T00:00" },
    { from: "2026-12-22T00:00", to: "2026-12-22T00:09" },
    { from: "2026-11-21T23:59", to: "2026-12-23T00:00" },
  ];
  for (const query of bad) {
    const range = parseAnalysisRange(query, now);
    assert.ok(range.error, JSON.stringify(query));
    assert.deepEqual([range.from, range.to, range.preset], [now - DAY, now, "24h"]);
  }
  assert.equal(
    parseAnalysisRange({ from: "2026-11-22T00:00", to: "2026-12-23T00:00" }, now).error,
    null,
  );
});

test("bucket size keeps every range within the row limit", () => {
  assert.deepEqual(
    RANGE_PRESETS.map(({ minutes }) => bucketMinutesFor(0, minutes * MINUTE)),
    [1, 5, 15, 30, 120],
  );
  for (let minutes = 10; minutes <= 31 * 24 * 60; minutes += 7) {
    // An unaligned start touches one bucket more.
    const buckets = Math.ceil(minutes / bucketMinutesFor(0, minutes * MINUTE)) + 1;
    assert.ok(buckets <= MAX_BUCKETS, `${minutes} minutes`);
  }
});

const base = Date.parse("2026-12-20T09:00:00Z");
const weigh = (potId, offset, grams, createdAt = 0, id = "a") => ({
  id,
  potId,
  grams,
  at: base + offset,
  createdAt,
});
const water = (id, potId, offset) => ({ id, potId, at: base + offset });

test("the valid duplicate matches the current-weight rule in any input order", () => {
  const rows = [
    weigh(1, 0, 1000, 1, "f"),
    weigh(1, 0, 1010, 2, "a"),
    weigh(1, 0, 1020, 2, "b"),
    weigh(2, 0, 500),
    weigh(1, HOUR, 900),
  ];
  for (const input of [rows, rows.toReversed()]) {
    assert.deepEqual(
      orderWeighIns(input).map(({ potId, grams }) => [potId, grams]),
      [[1, 1020], [2, 500], [1, 900]],
    );
  }
});

test("pairing windows are exactly ten minutes on each side", () => {
  assert.deepEqual(weighInWindows([weigh(3, 47_120, 1000)]), [
    { potId: 3, from: base + 47_120 - 600_000, to: base + 47_120 + 600_000 },
  ]);
});

test("weigh-ins pair by position and those without readings are dropped", () => {
  const weighIns = [weigh(1, 0, 1000), weigh(2, 0, 700), weigh(1, DAY, 950)];
  assert.deepEqual(pairWeightsWithVoltage(weighIns, [{ mv: 250, n: 4 }, null, { mv: 0, n: 1 }]), {
    pairs: [
      { potId: 1, at: base, grams: 1000, mv: 250, n: 4 },
      { potId: 1, at: base + DAY, grams: 950, mv: 0, n: 1 },
    ],
    dropped: 1,
  });
  assert.deepEqual(pairWeightsWithVoltage([], []), { pairs: [], dropped: 0 });
});

test("daily loss is scaled to 24 hours per pot from unordered input", () => {
  const result = dailyWaterLoss(
    [
      weigh(1, 60 * HOUR, 930),
      weigh(2, 0, 500),
      weigh(1, 0, 1000),
      weigh(2, DAY, 500),
      weigh(1, 12 * HOUR, 980),
    ],
    [],
  );
  // 20 g in 12 h = 40 g/day; 50 g in 48 h = 25 g/day; no change = 0.
  assert.deepEqual(
    result.intervals.map(({ potId, gramsPerDay }) => [potId, gramsPerDay]),
    [[1, 40], [2, 0], [1, 25]],
  );
  assert.deepEqual([result.watered, result.increases, result.tooShort], [0, 0, 0]);
});

test("an interval with a watering is excluded even when the weight fell", () => {
  const weighIns = [weigh(1, 0, 1000), weigh(1, DAY, 970), weigh(1, 2 * DAY, 940)];
  const loss = (...waterings) => {
    const { intervals, watered } = dailyWaterLoss(weighIns, waterings);
    return [intervals.map(({ gramsPerDay }) => gramsPerDay), watered];
  };
  assert.deepEqual(loss(), [[30, 30], 0]);
  assert.deepEqual(loss(water("a", 1, HOUR), water("b", 1, 2 * HOUR)), [[30], 1]);
  assert.deepEqual(loss(water("a", 2, HOUR)), [[30, 30], 0]);
  assert.deepEqual(loss(water("a", 1, -1), water("b", 1, 2 * DAY + 1)), [[30, 30], 0]);
  // Same instant as a weigh-in: the order is unknown, so both sides go.
  assert.deepEqual(loss(water("a", 1, DAY)), [[], 2]);
});

test("increases, short intervals and duplicates are not counted as loss", () => {
  const result = dailyWaterLoss(
    [
      weigh(1, 0, 1000, 1),
      weigh(1, 0, 990, 2),
      weigh(1, DAY, 960),
      weigh(1, DAY + 30 * MINUTE, 955),
      weigh(1, 2 * DAY, 1100),
      weigh(1, 3 * DAY, 1040),
    ],
    [],
  );
  assert.deepEqual(
    result.intervals.map(({ gramsPerDay }) => gramsPerDay),
    [30, 60],
  );
  assert.deepEqual([result.watered, result.increases, result.tooShort], [0, 1, 1]);
  assert.deepEqual(dailyWaterLoss([weigh(1, 0, 1000)], []).intervals, []);
});

test("waterings with a close neighbour or outside the range are not selected", () => {
  const events = [
    water("late", 1, 5 * HOUR),
    water("a", 1, 0),
    water("b", 1, 30 * MINUTE),
    water("c", 2, 10 * MINUTE),
    water("d", 1, 60 * MINUTE + 1),
    // Outside the range, but inside the window of "e".
    water("e", 3, 4 * HOUR),
    water("f", 3, 4 * HOUR + 20 * MINUTE),
  ];
  const { selected, overlapping } = selectWaterings(events, base, base + 4 * HOUR + 1, base + DAY);
  assert.deepEqual(selected.map(({ id }) => id), ["c", "d"]);
  assert.equal(overlapping, 3);
  // Two records at one instant exclude each other; the end of the range is open.
  assert.deepEqual(selectWaterings([water("a", 1, 0), water("b", 1, 0)], base, base + 1, base + DAY), {
    selected: [],
    overlapping: 2,
    unfinished: 0,
  });
  assert.deepEqual(selectWaterings([water("a", 1, 0)], base - 1, base, base + DAY), {
    selected: [],
    overlapping: 0,
    unfinished: 0,
  });
});

test("a watering is compared only once its later window has ended", () => {
  const events = [water("a", 1, 0)];
  const at = (now) => selectWaterings(events, base, base + HOUR, now);
  assert.deepEqual(at(base + 30 * MINUTE - 1), { selected: [], overlapping: 0, unfinished: 1 });
  assert.deepEqual(at(base + 30 * MINUTE), { selected: events, overlapping: 0, unfinished: 0 });
});

test("watering windows leave five minutes out and differences are after minus before", () => {
  const events = [water("a", 4, 0), water("b", 5, HOUR)];
  assert.deepEqual(wateringWindows(events.slice(0, 1)), [
    { potId: 4, from: base - 30 * MINUTE, to: base - 5 * MINUTE },
    { potId: 4, from: base + 5 * MINUTE, to: base + 30 * MINUTE },
  ]);
  const before = { mv: 600, n: 300 };
  const after = { mv: 640, n: 299 };
  assert.deepEqual(compareWaterings(events, [before, after, before, null]), {
    comparisons: [{ ...events[0], before, after, difference: 40 }],
    withoutReadings: 1,
  });
});

test("group means report how many pots contributed", () => {
  const buckets = [
    { at: 1, mv: [100, 300, 9999] },
    { at: 2, mv: [null, 300, 9999] },
    { at: 3, mv: [null, null, 9999] },
  ];
  assert.deepEqual(groupMeans(buckets, [1, 2]), [
    { at: 1, mean: 200, pots: 2 },
    { at: 2, mean: 300, pots: 1 },
  ]);
  assert.deepEqual(groupMeans(buckets, []), []);
});

test("the text alternative covers only the series it is given", () => {
  const first = { label: "1. Saksı", points: [[0, 1], [1, 2], [2, 3]] };
  assert.equal(
    summarizeSeries("Gerilim", [first, { label: "2. Saksı", points: [] }]),
    "Gerilim. 1. Saksı: 3 nokta, ortalama 2,0.",
  );
  assert.equal(summarizeSeries("Gerilim", []), "Gerilim. Gösterilen seri yok.");
});

test("the cache shares results until they expire and never keeps failures", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  let loads = 0;
  const cached = createResultCache({ ttlMs: 30_000, maxEntries: 1, keep: (value) => value !== "bad" });
  const load = (value) => async () => {
    loads += 1;
    if (value === "throw") throw new Error("load failed");
    return value;
  };
  assert.deepEqual(await Promise.all([cached("a", load("x")), cached("a", load("y"))]), ["x", "x"]);
  t.mock.timers.setTime(29_999);
  assert.equal(await cached("a", load("y")), "x");
  assert.equal(loads, 1);
  // Full: still answered, but not stored.
  assert.equal(await cached("b", load("1")), "1");
  assert.equal(await cached("b", load("2")), "2");
  t.mock.timers.setTime(30_000);
  assert.equal(await cached("a", load("bad")), "bad");
  await assert.rejects(cached("a", load("throw")));
  assert.equal(await cached("a", load("z")), "z");
});

test("demo samples stay inside the range and carry no experiment data", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-23T12:00:05Z") });
  for (const query of [
    ...RANGE_PRESETS.map(({ key }) => ({ range: key })),
    { from: "2026-12-22T00:00", to: "2026-12-22T00:10" },
  ]) {
    const { range, buckets, experiment } = await loadAnalysis(query, "demo");
    assert.ok(buckets.length > 0);
    assert.ok(buckets.every(({ at }) => at >= range.from && at < range.to), JSON.stringify(query));
    assert.deepEqual(experiment, { status: "demo" });
  }
});

/** Answers loadAnalysis; `options.watering` replaces the watering query. */
function fakeDatabase(options = {}) {
  const log = { windows: [], takes: {}, loads: 0, sql: [] };
  const list = (name, rows) => ({
    findMany: async (args) => {
      log.takes[name] = args.take;
      return typeof rows === "function" ? rows(args) : rows;
    },
  });
  const tx = {
    $executeRawUnsafe: async () => 0,
    $queryRaw: async (strings, ...values) => {
      log.sql.push(strings.join("?"));
      if (!strings.join("").includes("WITH ORDINALITY")) {
        log.loads += 1;
        return options.buckets ?? [];
      }
      const [channels, starts, ends] = values;
      log.windows.push(channels.map((channel, i) => [channel, starts[i], ends[i]]));
      return channels.map((channel, i) => ({ position: i + 1, mv: 100 * (i + 1), n: 7 }));
    },
    pot: list("pots", []),
    weightEntry: list("weights", options.weights ?? []),
    watering: list("waterings", options.waterings ?? []),
  };
  globalThis.__analysisTestPrisma.current = tx;
  return log;
}
globalThis.__analysisTestPrisma = {
  $transaction: (run) => run(globalThis.__analysisTestPrisma.current),
};

test("live data asks for exact windows and bounded rows", async () => {
  const at = new Date("2026-12-10T09:05:47.120Z");
  const log = fakeDatabase({
    weights: [{ id: "a", potId: 6, grams: { toFixed: () => "980.5" }, measuredAt: at, createdAt: at }],
    waterings: [{ id: "w", potId: 2, wateredAt: at }],
  });
  const query = { from: "2026-12-10T00:00", to: "2026-12-11T00:00" };
  const { experiment } = await loadAnalysis(query, "live");
  assert.deepEqual(log.windows, [
    [["6", "2026-12-10T08:55:47.120", "2026-12-10T09:15:47.120"]],
    [
      ["2", "2026-12-10T08:35:47.120", "2026-12-10T09:00:47.120"],
      ["2", "2026-12-10T09:10:47.120", "2026-12-10T09:35:47.120"],
    ],
  ]);
  assert.deepEqual(log.takes, { pots: 6, weights: MAX_WEIGH_INS + 1, waterings: MAX_WATERINGS + 1 });
  assert.deepEqual(experiment.weighInVoltages, [{ mv: 100, n: 7 }]);
  assert.equal(experiment.waterings.comparison.comparisons[0].difference, 100);

  // Only the sensor buckets come from the cache; an edited weight shows at once.
  const edited = fakeDatabase({
    weights: [{ id: "a", potId: 6, grams: { toFixed: () => "970" }, measuredAt: at, createdAt: at }],
  });
  const again = await loadAnalysis(query, "live");
  assert.equal(log.loads + edited.loads, 1);
  assert.equal(again.experiment.weighIns[0].grams, 970);
  assert.deepEqual(again.experiment.waterings.events, []);
});

test("0 mV is left out of every average and stays only in the zero count", async () => {
  const row = (bucket, values) => ({
    bucket, n: 3, soilTempC: 0, soilMoisture: 0, airTempC: 0, airHumidity: 0,
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].flatMap((c) => [[`e${c}`, values[c - 1]], [`z${c}`, 1]])),
  });
  const log = fakeDatabase({
    buckets: [row("2026-12-08T00:00:00Z", [200, null, 1, 1, 1, 1])],
    waterings: [{ id: "w", potId: 2, wateredAt: new Date("2026-12-08T09:00:00Z") }],
  });
  const { buckets } = await loadAnalysis({ from: "2026-12-08T00:00", to: "2026-12-09T00:00" }, "live");
  // The all-zero channel has no value, while a temperature or moisture of 0 is real.
  assert.deepEqual([buckets[0].mv[0], buckets[0].mv[1], buckets[0].zeros[1]], [200, null, 1]);
  assert.deepEqual([buckets[0].soilTempC, buckets[0].soilMoisture], [0, 0]);
  assert.equal(log.sql.length, 2);
  for (const sql of log.sql) assert.doesNotMatch(sql, /(AVG|COUNT)\("electrodeMv"/);
});

test("unreadable waterings leave the other experiment data usable", async () => {
  const fail = (code) => () => {
    throw Object.assign(new Error("query failed"), { code });
  };
  const query = { from: "2026-12-11T00:00", to: "2026-12-12T00:00" };
  // P2021 is a missing table: a failed deployment, not an empty result.
  for (const code of ["P1001", "P2021"]) {
    fakeDatabase({ waterings: fail(code) });
    const { experiment } = await loadAnalysis(query, "live");
    assert.equal(experiment.status, "ready");
    assert.deepEqual(experiment.waterings, { status: "error" });
    fakeDatabase({ weights: fail(code) });
    assert.deepEqual((await loadAnalysis(query, "live")).experiment, { status: "error" });
  }
  fakeDatabase();
  assert.equal((await loadAnalysis(query, "live")).experiment.waterings.status, "ready");
});

test("CSV numbers use a decimal comma and never an exponent", () => {
  assert.equal(csvNumber(1234567.891), "1234567,891");
  assert.equal(csvNumber(-0.5), "-0,5");
  assert.equal(csvNumber(1e-7), "0");
  assert.equal(csvNumber(-1e-7), "0");
  assert.equal(csvNumber(Number.NaN), "");
});

test("CSV text cannot start a formula or break a row", () => {
  for (const text of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", " =1"]) {
    assert.equal(csvText(text), `'${text}`);
  }
  assert.equal(csvText('=A1;"x"'), `"'=A1;""x"""`);
  assert.equal(csvText("1. Saksı"), "1. Saksı");
  assert.equal(
    toCsv(["seri", "mv"], [["Çiğdem;1", -2.5], ["-x", null]]),
    '\uFEFFseri;mv\r\n"Çiğdem;1";-2,5\r\n\'-x;\r\n',
  );
});

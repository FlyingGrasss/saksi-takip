import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";

// The database is an in-memory stand-in; no connection is ever opened.
const src = new URL("../src/", import.meta.url);
const stubs = {
  "server-only": "export {};",
  "@/lib/db": "export const prisma = globalThis.__rangesTestPrisma;",
  "./db": "export const prisma = globalThis.__rangesTestPrisma;",
  "@/lib/view-mode": "export const resolveViewMode = async () => 'live';",
  "next/server": "export const connection = async () => {};",
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(stubs, specifier)) {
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

const { RANGE_MINUTES, formatBucket } = await import("../src/lib/format.ts");
const { normalizeRange } = await import("../src/lib/readings.ts");
const routes = {
  readings: (await import("../src/app/api/readings/route.ts")).GET,
  export: (await import("../src/app/api/export/route.ts")).GET,
};

const NOW = Date.UTC(2026, 11, 23, 9);
/** Range in minutes → bucket width in seconds. */
const BUCKET_SECONDS = {
  1: 5,
  5: 10,
  10: 30,
  30: 60,
  60: 60,
  360: 180,
  1440: 600,
  10080: 3600,
};
const ALL = Object.keys(BUCKET_SECONDS);

let queries;

beforeEach((t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  queries = [];
  globalThis.__rangesTestPrisma = {
    $queryRaw: async (_sql, ...values) => {
      queries.push(values);
      return [];
    },
    reading: { findFirst: async () => null },
    deviceStatus: { findUnique: async () => null },
  };
});

const call = (name, query = "") =>
  routes[name](new Request(`https://panel.test/api/${name}${query}`));

test("normalizeRange accepts every listed range and nothing else", () => {
  assert.deepEqual(RANGE_MINUTES.map(String), ALL);
  for (const value of ALL) assert.equal(normalizeRange(value), Number(value));
  assert.equal(normalizeRange(null), 60);
  for (const value of ["", "0", "2", "15", "-1", "1.0", "abc"]) {
    assert.equal(normalizeRange(value), null, value);
  }
});

for (const name of Object.keys(routes)) {
  test(`/api/${name} queries each range with its own window and bucket`, async () => {
    for (const value of ALL) {
      queries = [];
      const response = await call(name, `?minutes=${value}`);
      assert.equal(response.status, 200, value);
      const [bucketSeconds, , since] = queries[0];
      assert.equal(bucketSeconds, BUCKET_SECONDS[value]);
      assert.equal(since.getTime(), NOW - Number(value) * 60_000);
      if (name === "readings") {
        assert.equal((await response.json()).bucketMinutes, BUCKET_SECONDS[value] / 60);
      }
    }
  });

  test(`/api/${name} defaults to 60 minutes and rejects an unknown range`, async () => {
    assert.equal((await call(name)).status, 200);
    assert.equal(queries[0][2].getTime(), NOW - 60 * 60_000);

    queries = [];
    const response = await call(name, "?minutes=15");
    assert.equal(response.status, 400);
    assert.match(
      await response.text(),
      /minutes must be one of 1, 5, 10, 30, 60, 360, 1440, 10080\./,
    );
    assert.equal(queries.length, 0);
  });
}

test("bucket widths below a minute are written in seconds", () => {
  assert.equal(formatBucket(5 / 60), "5 sn");
  assert.equal(formatBucket(10 / 60), "10 sn");
  assert.equal(formatBucket(0.5), "30 sn");
  assert.equal(formatBucket(1), "1 dk");
  assert.equal(formatBucket(60), "60 dk");
});

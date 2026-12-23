import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Resolves "@/..." and extensionless siblings. Nothing here loads the database.
const src = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, src).href, context);
    }
    const isBareSibling = /^\.\/[\w-]+$/.test(specifier) && context.parentURL?.endsWith(".ts");
    return nextResolve(isBareSibling ? `${specifier}.ts` : specifier, context);
  },
});

const { toPotProfile, toPotProfiles } = await import("../src/components/dashboard/profiles.ts");
const { channelNames, renameAlerts } = await import("../src/components/dashboard/helpers.ts");

const summary = (id, extra = {}) => ({
  id,
  number: id,
  name: null,
  moistureGroup: null,
  currentWeightG: null,
  targetWeightG: null,
  lastWeighedAt: null,
  waterDeficitMl: null,
  ...extra,
});
const six = (extra = {}) => [1, 2, 3, 4, 5, 6].map((id) => summary(id, extra[id]));

test("missing values read Veri yok while a met target reads 0 mL", () => {
  const empty = toPotProfile(summary(1));
  assert.equal(empty.title, "1. Saksı");
  for (const key of ["group", "currentWeight", "targetWeight", "waterDeficit", "lastWeighedAt"]) {
    assert.equal(empty[key], "Veri yok", key);
  }

  const met = toPotProfile(
    summary(1, { currentWeightG: "1500", targetWeightG: "1450.5", waterDeficitMl: 0 }),
  );
  assert.equal(met.waterDeficit, "0 mL");
  assert.equal(met.targetWeight, "1.450,5 g");
});

test("weigh-in times are shown in Istanbul time", () => {
  const profile = toPotProfile(summary(1, { lastWeighedAt: "2026-12-23T22:30:00.000Z" }));
  assert.match(profile.lastWeighedAt, /^24\.12\.2026 01:30$/);
});

test("fewer than six pots is a failure, not missing data", () => {
  assert.equal(toPotProfiles(six()).length, 6);
  assert.throws(() => toPotProfiles(six().slice(1)));
});

test("names follow the channel, not the edited number", () => {
  const items = toPotProfiles(six({ 1: { number: 2 }, 2: { number: 1 } }));
  const names = channelNames({ status: "ready", items });
  assert.deepEqual(names.slice(0, 3), ["2. Saksı", "1. Saksı", "3. Saksı"]);
  assert.equal(channelNames({ status: "error" })[0], "Kanal 1");
  assert.equal(channelNames({ status: "demo" })[0], "1. Saksı");

  const alerts = [
    { key: "pot-0-low", title: "1. Saksı gerilimi düşük", detail: "", severity: "warning" },
    { key: "moisture-low", title: "Toprak çok kuru", detail: "", severity: "danger" },
  ];
  assert.deepEqual(
    renameAlerts(alerts, names).map((alert) => alert.title),
    ["2. Saksı gerilimi düşük", "Toprak çok kuru"],
  );
});

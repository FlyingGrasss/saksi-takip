import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Static checks only: `pnpm test` has no database.
const read = (path) => readFileSync(new URL(`../prisma/${path}`, import.meta.url), "utf8");
const sql = read("migrations/20261224010000_experiment_operations/migration.sql").replace(/--.*$/gm, "");
const schema = read("schema.prisma");

const TABLES = {
  ExperimentSettings: "experiment_settings",
  CalibrationTrial: "calibration_trials",
  Electrode: "electrodes",
  JournalEntry: "journal_entries",
  JournalTask: "journal_tasks",
  ExperimentCorrection: "experiment_corrections",
};

const createTable = (table) => sql.match(new RegExp(`CREATE TABLE "${table}" \\(([\\s\\S]*?)\\n\\);`))?.[1] ?? "";
const checkOf = (name) => {
  const start = sql.indexOf(`ADD CONSTRAINT "${name}" CHECK`);
  assert.notEqual(start, -1, `${name} is missing`);
  const rest = sql.slice(start + 1);
  return rest.slice(0, rest.search(/ADD CONSTRAINT|;/));
};

test("the migration is one transaction and never touches existing rows", () => {
  assert.match(sql.trim(), /^BEGIN;[\s\S]*COMMIT;$/);
  assert.doesNotMatch(sql, /\b(UPDATE "|DELETE FROM|TRUNCATE|DROP (TABLE|COLUMN|TYPE|INDEX))/);
  assert.deepEqual(
    [...sql.matchAll(/DROP CONSTRAINT "(\w+)"/g)].map((match) => match[1]),
    ["experiment_assets_owner_check", "experiment_assets_mime_check"],
  );
});

test("only settings row 1 is seeded, without dates or thresholds", () => {
  assert.deepEqual(sql.match(/INSERT INTO[^;]*;/g), [
    'INSERT INTO "experiment_settings" ("id") VALUES (1);',
  ]);
  const settings = createTable("experiment_settings");
  for (const column of [
    "startDate",
    "endDate",
    "plannedDeviceId",
    "pumpFlowOverrideMlPerSecond",
    "sharedMoistureMinPct",
    "sharedMoistureMaxPct",
    "voltageDeltaMv",
  ]) {
    const line = settings.split("\n").find((text) => text.includes(`"${column}"`));
    assert.ok(line, `${column} is missing`);
    assert.doesNotMatch(line, /NOT NULL|DEFAULT/, column);
  }
});

test("every new table has the schema's columns, RLS and no outside grants", () => {
  const revokes = sql.match(/REVOKE ALL ON TABLE[\s\S]*?FROM (PUBLIC|%I)/g) ?? [];
  assert.equal(revokes.length, 2);
  for (const [model, table] of Object.entries(TABLES)) {
    const body = schema.match(new RegExp(`model ${model} \\{([\\s\\S]*?)\\n\\}`))[1];
    const fields = [...body.matchAll(/^ {2}(\w+)\s+(\w+)/gm)]
      .filter(([, , type]) => type !== "Pot" && type !== "ExperimentAsset")
      .map((match) => match[1]);
    const columns = [...createTable(table).matchAll(/^ {4}"(\w+)"/gm)].map((match) => match[1]);
    assert.deepEqual(columns, fields, table);
    assert.ok(sql.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`), table);
    for (const revoke of revokes) assert.ok(revoke.includes(`"${table}"`), table);
  }
  assert.match(sql, /REVOKE ALL ON SEQUENCE "experiment_corrections_id_seq" FROM PUBLIC;/);
  assert.match(sql, /REVOKE ALL ON SEQUENCE "experiment_corrections_id_seq" FROM %I/);
});

test("every new decimal without an upper bound rejects NaN", () => {
  const checks = sql.slice(sql.indexOf('ADD CONSTRAINT "experiment_settings_id_check"'));
  let seen = 0;
  for (const table of Object.values(TABLES)) {
    for (const [, column] of createTable(table).matchAll(/"(\w+)" DECIMAL/g)) {
      seen += 1;
      // The shared moisture pair is capped at 100, which already excludes NaN.
      if (column.startsWith("sharedMoisture")) continue;
      assert.ok(checks.includes(`"${column}" <> 'NaN'`), `${table}.${column}`);
    }
  }
  assert.equal(seen, 17);
  assert.match(checkOf("experiment_settings_sharedMoisture_check"), /"sharedMoistureMaxPct" <= 100/);
});

test("assets have one of four owners and at most three WebP photos per new owner", () => {
  assert.match(
    checkOf("experiment_assets_owner_check"),
    /num_nonnulls\("potId", "labResultId", "electrodeId", "journalEntryId"\) = 1/,
  );
  assert.match(checkOf("experiment_assets_mime_check"), /\("mime" = 'PDF'\) = \("labResultId" IS NOT NULL\)/);
  assert.match(checkOf("experiment_assets_mime_check"), /"mime" = 'WEBP'/);
  assert.match(checkOf("experiment_assets_photoSlot_check"), /BETWEEN 1 AND 3/);
  for (const owner of ["electrodeId", "journalEntryId"]) {
    assert.ok(sql.includes(`ON "experiment_assets"("${owner}", "photoSlot");`), owner);
    assert.match(sql, new RegExp(`"experiment_assets_${owner}_fkey"[^;]*ON DELETE CASCADE`));
  }
});

test("a pot position holds one fitted electrode at a time", () => {
  assert.match(
    sql,
    /CREATE UNIQUE INDEX "electrodes_potId_position_active_key" ON "electrodes"\("potId", "position"\) WHERE "replacedOn" IS NULL;/,
  );
});

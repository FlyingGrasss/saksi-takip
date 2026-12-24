-- Additive only: existing rows are not changed. experiment_assets gets three
-- nullable columns, and its owner and mime checks are replaced by wider ones.
BEGIN;

-- The new labels cannot be used before this transaction commits.
ALTER TYPE "CreateReceiptKind" ADD VALUE 'CALIBRATION_TRIAL';
ALTER TYPE "CreateReceiptKind" ADD VALUE 'ELECTRODE';
ALTER TYPE "CreateReceiptKind" ADD VALUE 'JOURNAL_ENTRY';
ALTER TYPE "CreateReceiptKind" ADD VALUE 'JOURNAL_TASK';
ALTER TYPE "CreateReceiptKind" ADD VALUE 'EXPERIMENT_PHOTO';

CREATE TYPE "CalibrationTrialKind" AS ENUM ('SOIL_MOISTURE', 'SOIL_WATER_HOLDING', 'FILTER_CONTROL', 'ADS1115_MULTIMETER');
CREATE TYPE "ElectrodePosition" AS ENUM ('A', 'B');
CREATE TYPE "JournalEntryKind" AS ENUM ('OBSERVATION', 'PROBLEM', 'INTERVENTION');
CREATE TYPE "CorrectionAction" AS ENUM ('UPDATE', 'DELETE');
CREATE TYPE "CorrectionEntity" AS ENUM ('POT', 'LAB_RESULT', 'WEIGHT_ENTRY', 'WATERING', 'PUMP_CALIBRATION', 'SETTINGS', 'CALIBRATION_TRIAL', 'ELECTRODE', 'JOURNAL_ENTRY', 'JOURNAL_TASK');

CREATE TABLE "experiment_settings" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "startDate" DATE,
    "endDate" DATE,
    "plannedSampleSeconds" INTEGER NOT NULL DEFAULT 5,
    "plannedDeviceId" VARCHAR(64),
    "pumpFlowOverrideMlPerSecond" DECIMAL(9,3),
    "sharedMoistureMinPct" DECIMAL(5,2),
    "sharedMoistureMaxPct" DECIMAL(5,2),
    "voltageDeltaMv" DECIMAL(8,2),
    "voltageWindowMinutes" SMALLINT NOT NULL DEFAULT 10,
    "wateringDeficitMl" DECIMAL(9,2) NOT NULL DEFAULT 0,
    "maxWeighInAgeHours" SMALLINT NOT NULL DEFAULT 24,
    "offlineAfterSeconds" INTEGER NOT NULL DEFAULT 120,
    "dailyDueMinute" SMALLINT NOT NULL DEFAULT 1380,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "experiment_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "calibration_trials" (
    "id" UUID NOT NULL,
    "kind" "CalibrationTrialKind" NOT NULL,
    "seriesLabel" VARCHAR(80) NOT NULL,
    "measuredAt" TIMESTAMPTZ(3) NOT NULL,
    "measuredBy" VARCHAR(80) NOT NULL,
    "note" VARCHAR(500),
    "dryAdcCount" SMALLINT,
    "wetAdcCount" SMALLINT,
    "drainedWetSoilG" DECIMAL(9,2),
    "filterMetric" VARCHAR(48),
    "filterUnit" VARCHAR(24),
    "filterBefore" DECIMAL(16,6),
    "filterAfter" DECIMAL(16,6),
    "adsChannel" SMALLINT,
    "adsMv" DECIMAL(8,2),
    "multimeterMv" DECIMAL(8,2),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "calibration_trials_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "electrodes" (
    "id" UUID NOT NULL,
    "potId" SMALLINT NOT NULL,
    "position" "ElectrodePosition" NOT NULL,
    "material" VARCHAR(80) NOT NULL,
    "lengthMm" DECIMAL(8,2) NOT NULL,
    "widthMm" DECIMAL(8,2),
    "thicknessMm" DECIMAL(8,2),
    "diameterMm" DECIMAL(8,2),
    "contactAreaMm2" DECIMAL(12,3),
    "startMassG" DECIMAL(10,4) NOT NULL,
    "endMassG" DECIMAL(10,4),
    "oxidationNote" VARCHAR(1000),
    "fittedOn" DATE NOT NULL,
    "replacedOn" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "electrodes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "kind" "JournalEntryKind" NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedBy" VARCHAR(80) NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "journal_tasks" (
    "id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "addedBy" VARCHAR(80) NOT NULL,
    "completedAt" TIMESTAMPTZ(3),
    "completedBy" VARCHAR(80),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_tasks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "experiment_corrections" (
    "id" BIGSERIAL NOT NULL,
    "entity" "CorrectionEntity" NOT NULL,
    "entityId" VARCHAR(64) NOT NULL,
    "action" "CorrectionAction" NOT NULL,
    "fromVersion" INTEGER NOT NULL,
    "toVersion" INTEGER,
    "changedFields" TEXT[],
    "before" JSONB NOT NULL,
    "after" JSONB,
    "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "experiment_corrections_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "experiment_assets"
    ADD COLUMN "electrodeId" UUID,
    ADD COLUMN "journalEntryId" UUID,
    ADD COLUMN "photoSlot" SMALLINT;

CREATE INDEX "calibration_trials_kind_measuredAt_id_idx" ON "calibration_trials"("kind", "measuredAt" DESC, "id" DESC);
CREATE INDEX "calibration_trials_kind_seriesLabel_measuredAt_id_idx" ON "calibration_trials"("kind", "seriesLabel", "measuredAt" DESC, "id" DESC);
CREATE INDEX "electrodes_potId_position_fittedOn_id_idx" ON "electrodes"("potId", "position", "fittedOn" DESC, "id" DESC);
-- One fitted electrode per pot and position. Prisma's schema does not show this index.
CREATE UNIQUE INDEX "electrodes_potId_position_active_key" ON "electrodes"("potId", "position") WHERE "replacedOn" IS NULL;
CREATE INDEX "journal_entries_occurredAt_id_idx" ON "journal_entries"("occurredAt" DESC, "id" DESC);
CREATE INDEX "journal_tasks_day_createdAt_id_idx" ON "journal_tasks"("day", "createdAt", "id");
CREATE INDEX "experiment_corrections_changedAt_id_idx" ON "experiment_corrections"("changedAt" DESC, "id" DESC);
CREATE UNIQUE INDEX "experiment_corrections_entity_entityId_fromVersion_key" ON "experiment_corrections"("entity", "entityId", "fromVersion");
CREATE UNIQUE INDEX "experiment_assets_electrodeId_photoSlot_key" ON "experiment_assets"("electrodeId", "photoSlot");
CREATE UNIQUE INDEX "experiment_assets_journalEntryId_photoSlot_key" ON "experiment_assets"("journalEntryId", "photoSlot");

ALTER TABLE "electrodes" ADD CONSTRAINT "electrodes_potId_fkey" FOREIGN KEY ("potId") REFERENCES "pots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "experiment_assets" ADD CONSTRAINT "experiment_assets_electrodeId_fkey" FOREIGN KEY ("electrodeId") REFERENCES "electrodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "experiment_assets" ADD CONSTRAINT "experiment_assets_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Postgres orders NaN above every number, so it is excluded by name where there
-- is no upper bound. A check passes on NULL, so required values are tested with
-- num_nonnulls or IS NOT NULL.
ALTER TABLE "experiment_settings"
    ADD CONSTRAINT "experiment_settings_id_check" CHECK ("id" = 1),
    ADD CONSTRAINT "experiment_settings_dates_check" CHECK ("startDate" <= "endDate"),
    ADD CONSTRAINT "experiment_settings_plannedSampleSeconds_check" CHECK ("plannedSampleSeconds" BETWEEN 5 AND 3600),
    ADD CONSTRAINT "experiment_settings_plannedDeviceId_check" CHECK ("plannedDeviceId" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]*$'),
    ADD CONSTRAINT "experiment_settings_pumpFlowOverrideMlPerSecond_check" CHECK ("pumpFlowOverrideMlPerSecond" > 0 AND "pumpFlowOverrideMlPerSecond" <> 'NaN'),
    ADD CONSTRAINT "experiment_settings_sharedMoisture_check" CHECK (
        ("sharedMoistureMinPct" IS NULL AND "sharedMoistureMaxPct" IS NULL)
        OR (
            "sharedMoistureMinPct" IS NOT NULL
            AND "sharedMoistureMaxPct" IS NOT NULL
            AND "sharedMoistureMinPct" >= 0
            AND "sharedMoistureMinPct" <= "sharedMoistureMaxPct"
            AND "sharedMoistureMaxPct" <= 100
        )
    ),
    ADD CONSTRAINT "experiment_settings_voltageDeltaMv_check" CHECK ("voltageDeltaMv" > 0 AND "voltageDeltaMv" <> 'NaN'),
    ADD CONSTRAINT "experiment_settings_voltageWindowMinutes_check" CHECK ("voltageWindowMinutes" BETWEEN 1 AND 60),
    ADD CONSTRAINT "experiment_settings_wateringDeficitMl_check" CHECK ("wateringDeficitMl" >= 0 AND "wateringDeficitMl" <> 'NaN'),
    ADD CONSTRAINT "experiment_settings_maxWeighInAgeHours_check" CHECK ("maxWeighInAgeHours" BETWEEN 1 AND 168),
    ADD CONSTRAINT "experiment_settings_offlineAfterSeconds_check" CHECK ("offlineAfterSeconds" BETWEEN 30 AND 3600),
    ADD CONSTRAINT "experiment_settings_dailyDueMinute_check" CHECK ("dailyDueMinute" BETWEEN 0 AND 1439),
    ADD CONSTRAINT "experiment_settings_version_check" CHECK ("version" >= 1);

-- fields_check decides which values are set for each kind; the others test the values.
ALTER TABLE "calibration_trials"
    ADD CONSTRAINT "calibration_trials_fields_check" CHECK (
        num_nonnulls("dryAdcCount", "wetAdcCount")
            = CASE WHEN "kind" = 'SOIL_MOISTURE' THEN 2 ELSE 0 END
        AND num_nonnulls("drainedWetSoilG")
            = CASE WHEN "kind" = 'SOIL_WATER_HOLDING' THEN 1 ELSE 0 END
        AND num_nonnulls("filterMetric", "filterUnit", "filterBefore", "filterAfter")
            = CASE WHEN "kind" = 'FILTER_CONTROL' THEN 4 ELSE 0 END
        AND num_nonnulls("adsChannel", "adsMv", "multimeterMv")
            = CASE WHEN "kind" = 'ADS1115_MULTIMETER' THEN 3 ELSE 0 END
    ),
    ADD CONSTRAINT "calibration_trials_adc_check" CHECK ("wetAdcCount" >= 0 AND "dryAdcCount" > "wetAdcCount" AND "dryAdcCount" <= 4095),
    ADD CONSTRAINT "calibration_trials_drainedWetSoilG_check" CHECK ("drainedWetSoilG" >= 100 AND "drainedWetSoilG" <> 'NaN'),
    ADD CONSTRAINT "calibration_trials_filterLabels_check" CHECK (btrim("filterMetric") <> '' AND btrim("filterUnit") <> ''),
    ADD CONSTRAINT "calibration_trials_filterValues_check" CHECK ("filterBefore" <> 'NaN' AND "filterAfter" <> 'NaN'),
    ADD CONSTRAINT "calibration_trials_adsChannel_check" CHECK ("adsChannel" BETWEEN 1 AND 6),
    ADD CONSTRAINT "calibration_trials_adsMv_check" CHECK ("adsMv" >= 0 AND "adsMv" <> 'NaN'),
    ADD CONSTRAINT "calibration_trials_multimeterMv_check" CHECK ("multimeterMv" >= 0 AND "multimeterMv" <> 'NaN'),
    ADD CONSTRAINT "calibration_trials_version_check" CHECK ("version" >= 1);

-- endMassG may exceed startMassG: a negative loss is a valid result.
ALTER TABLE "electrodes"
    ADD CONSTRAINT "electrodes_lengthMm_check" CHECK ("lengthMm" > 0 AND "lengthMm" <> 'NaN'),
    ADD CONSTRAINT "electrodes_widthMm_check" CHECK ("widthMm" > 0 AND "widthMm" <> 'NaN'),
    ADD CONSTRAINT "electrodes_thicknessMm_check" CHECK ("thicknessMm" > 0 AND "thicknessMm" <> 'NaN'),
    ADD CONSTRAINT "electrodes_diameterMm_check" CHECK ("diameterMm" > 0 AND "diameterMm" <> 'NaN'),
    ADD CONSTRAINT "electrodes_contactAreaMm2_check" CHECK ("contactAreaMm2" > 0 AND "contactAreaMm2" <> 'NaN'),
    ADD CONSTRAINT "electrodes_startMassG_check" CHECK ("startMassG" > 0 AND "startMassG" <> 'NaN'),
    ADD CONSTRAINT "electrodes_endMassG_check" CHECK ("endMassG" > 0 AND "endMassG" <> 'NaN'),
    ADD CONSTRAINT "electrodes_dates_check" CHECK ("fittedOn" <= "replacedOn"),
    ADD CONSTRAINT "electrodes_version_check" CHECK ("version" >= 1);

ALTER TABLE "journal_entries"
    ADD CONSTRAINT "journal_entries_version_check" CHECK ("version" >= 1);

ALTER TABLE "journal_tasks"
    ADD CONSTRAINT "journal_tasks_completion_check" CHECK (("completedAt" IS NULL) = ("completedBy" IS NULL)),
    ADD CONSTRAINT "journal_tasks_version_check" CHECK ("version" >= 1);

ALTER TABLE "experiment_corrections"
    ADD CONSTRAINT "experiment_corrections_fromVersion_check" CHECK ("fromVersion" >= 1),
    ADD CONSTRAINT "experiment_corrections_action_check" CHECK (
        CASE "action"
            WHEN 'UPDATE' THEN "toVersion" IS NOT NULL AND "toVersion" = "fromVersion" + 1 AND "after" IS NOT NULL
            ELSE "toVersion" IS NULL AND "after" IS NULL
        END
    );

-- Lab results keep PDF and pots keep images; the new owners take WebP only.
-- experiment_assets_bytes_check stays as it is.
ALTER TABLE "experiment_assets"
    DROP CONSTRAINT "experiment_assets_owner_check",
    DROP CONSTRAINT "experiment_assets_mime_check",
    ADD CONSTRAINT "experiment_assets_owner_check" CHECK (num_nonnulls("potId", "labResultId", "electrodeId", "journalEntryId") = 1),
    ADD CONSTRAINT "experiment_assets_mime_check" CHECK (
        ("mime" = 'PDF') = ("labResultId" IS NOT NULL)
        AND ("mime" = 'WEBP' OR num_nonnulls("electrodeId", "journalEntryId") = 0)
    ),
    ADD CONSTRAINT "experiment_assets_photoSlot_check" CHECK (
        ("photoSlot" IS NOT NULL) = (num_nonnulls("electrodeId", "journalEntryId") = 1)
        AND ("photoSlot" IS NULL OR "photoSlot" BETWEEN 1 AND 3)
    );

-- Dates and thresholds stay NULL until the team enters them.
INSERT INTO "experiment_settings" ("id") VALUES (1);

-- As in phase 1: Prisma connects as the owner, nobody else gets access.
ALTER TABLE "experiment_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "calibration_trials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "electrodes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "journal_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "journal_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "experiment_corrections" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    "experiment_settings", "calibration_trials", "electrodes",
    "journal_entries", "journal_tasks", "experiment_corrections"
FROM PUBLIC;
REVOKE ALL ON SEQUENCE "experiment_corrections_id_seq" FROM PUBLIC;

DO $$
DECLARE
    role_name TEXT;
BEGIN
    FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
    LOOP
        EXECUTE format(
            'REVOKE ALL ON TABLE "experiment_settings", "calibration_trials", "electrodes", '
            '"journal_entries", "journal_tasks", "experiment_corrections" FROM %I',
            role_name
        );
        EXECUTE format('REVOKE ALL ON SEQUENCE "experiment_corrections_id_seq" FROM %I', role_name);
    END LOOP;
END
$$;

COMMIT;

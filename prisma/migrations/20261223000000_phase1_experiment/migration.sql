-- Additive only: new types and tables, readings is untouched.
BEGIN;

-- CreateEnum
CREATE TYPE "MoistureGroup" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "AssetMime" AS ENUM ('PDF', 'JPEG', 'PNG', 'WEBP');

-- CreateEnum
CREATE TYPE "CreateReceiptKind" AS ENUM ('LAB_RESULT', 'WEIGHT_ENTRY');

-- CreateTable
CREATE TABLE "pots" (
    "id" SMALLINT NOT NULL,
    "number" SMALLINT NOT NULL,
    "name" VARCHAR(80),
    "moistureGroup" "MoistureGroup",
    "startWeightG" DECIMAL(9,2),
    "targetWeightG" DECIMAL(9,2),
    "targetMoistureMinPct" DECIMAL(5,2),
    "targetMoistureMaxPct" DECIMAL(5,2),
    "soilType" VARCHAR(120),
    "electrodeSpacingMm" DECIMAL(8,2),
    "electrodeBurialDepthMm" DECIMAL(8,2),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "weight_entries" (
    "id" UUID NOT NULL,
    "potId" SMALLINT NOT NULL,
    "grams" DECIMAL(9,2) NOT NULL,
    "measuredAt" TIMESTAMPTZ(3) NOT NULL,
    "measuredBy" VARCHAR(80) NOT NULL,
    "note" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "weight_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_results" (
    "id" UUID NOT NULL,
    "potId" SMALLINT,
    "laboratoryName" VARCHAR(120) NOT NULL,
    "analysisDate" DATE NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lab_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lab_parameters" (
    "labResultId" UUID NOT NULL,
    "key" VARCHAR(96) NOT NULL,
    "customLabel" VARCHAR(80),
    "numericValue" DECIMAL(20,8),
    "textValue" VARCHAR(120),
    "unit" VARCHAR(32),
    "method" VARCHAR(160) NOT NULL,

    CONSTRAINT "lab_parameters_pkey" PRIMARY KEY ("labResultId","key")
);

-- CreateTable
CREATE TABLE "experiment_assets" (
    "id" UUID NOT NULL,
    "potId" SMALLINT,
    "labResultId" UUID,
    "mime" "AssetMime" NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "experiment_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "experiment_create_receipts" (
    "id" UUID NOT NULL,
    "kind" "CreateReceiptKind" NOT NULL,
    "requestDigest" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "experiment_create_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "editor_login_attempts" (
    "bucket" VARCHAR(96) NOT NULL,
    "count" INTEGER NOT NULL,
    "windowStart" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "editor_login_attempts_pkey" PRIMARY KEY ("bucket")
);

-- CreateIndex
CREATE UNIQUE INDEX "pots_number_key" ON "pots"("number");

-- CreateIndex
CREATE INDEX "weight_entries_potId_measuredAt_createdAt_id_idx" ON "weight_entries"("potId", "measuredAt" DESC, "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "lab_results_analysisDate_id_idx" ON "lab_results"("analysisDate" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "lab_results_potId_analysisDate_id_idx" ON "lab_results"("potId", "analysisDate" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "experiment_assets_potId_key" ON "experiment_assets"("potId");

-- CreateIndex
CREATE UNIQUE INDEX "experiment_assets_labResultId_key" ON "experiment_assets"("labResultId");

-- AddForeignKey
ALTER TABLE "weight_entries" ADD CONSTRAINT "weight_entries_potId_fkey" FOREIGN KEY ("potId") REFERENCES "pots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_results" ADD CONSTRAINT "lab_results_potId_fkey" FOREIGN KEY ("potId") REFERENCES "pots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lab_parameters" ADD CONSTRAINT "lab_parameters_labResultId_fkey" FOREIGN KEY ("labResultId") REFERENCES "lab_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "experiment_assets" ADD CONSTRAINT "experiment_assets_potId_fkey" FOREIGN KEY ("potId") REFERENCES "pots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "experiment_assets" ADD CONSTRAINT "experiment_assets_labResultId_fkey" FOREIGN KEY ("labResultId") REFERENCES "lab_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CHECK constraints. Postgres orders NaN above every number, so it is excluded
-- by name where there is no upper bound.
ALTER TABLE "pots"
    ADD CONSTRAINT "pots_id_check" CHECK ("id" BETWEEN 1 AND 6),
    ADD CONSTRAINT "pots_number_check" CHECK ("number" BETWEEN 1 AND 999),
    ADD CONSTRAINT "pots_version_check" CHECK ("version" >= 1),
    ADD CONSTRAINT "pots_startWeightG_check" CHECK ("startWeightG" > 0 AND "startWeightG" <> 'NaN'),
    ADD CONSTRAINT "pots_targetWeightG_check" CHECK ("targetWeightG" > 0 AND "targetWeightG" <> 'NaN'),
    ADD CONSTRAINT "pots_electrodeSpacingMm_check" CHECK ("electrodeSpacingMm" > 0 AND "electrodeSpacingMm" <> 'NaN'),
    ADD CONSTRAINT "pots_electrodeBurialDepthMm_check" CHECK ("electrodeBurialDepthMm" > 0 AND "electrodeBurialDepthMm" <> 'NaN'),
    ADD CONSTRAINT "pots_targetMoisture_check" CHECK (
        ("targetMoistureMinPct" IS NULL AND "targetMoistureMaxPct" IS NULL)
        OR (
            "targetMoistureMinPct" IS NOT NULL
            AND "targetMoistureMaxPct" IS NOT NULL
            AND "targetMoistureMinPct" >= 0
            AND "targetMoistureMinPct" <= "targetMoistureMaxPct"
            AND "targetMoistureMaxPct" <= 100
        )
    );

ALTER TABLE "weight_entries"
    ADD CONSTRAINT "weight_entries_grams_check" CHECK ("grams" > 0 AND "grams" <> 'NaN'),
    ADD CONSTRAINT "weight_entries_version_check" CHECK ("version" >= 1);

ALTER TABLE "lab_results"
    ADD CONSTRAINT "lab_results_version_check" CHECK ("version" >= 1);

ALTER TABLE "lab_parameters"
    ADD CONSTRAINT "lab_parameters_value_check" CHECK (num_nonnulls("numericValue", "textValue") = 1),
    ADD CONSTRAINT "lab_parameters_numericValue_check" CHECK ("numericValue" <> 'NaN'),
    ADD CONSTRAINT "lab_parameters_unit_check" CHECK (
        "numericValue" IS NULL OR ("unit" IS NOT NULL AND btrim("unit") <> '')
    ),
    ADD CONSTRAINT "lab_parameters_customLabel_check" CHECK (
        starts_with("key", 'custom:') = ("customLabel" IS NOT NULL)
        AND "key" <> 'custom:'
        AND ("customLabel" IS NULL OR btrim("customLabel") <> '')
    );

ALTER TABLE "experiment_assets"
    ADD CONSTRAINT "experiment_assets_owner_check" CHECK (num_nonnulls("potId", "labResultId") = 1),
    ADD CONSTRAINT "experiment_assets_mime_check" CHECK (("mime" = 'PDF') = ("labResultId" IS NOT NULL)),
    ADD CONSTRAINT "experiment_assets_bytes_check" CHECK (octet_length("bytes") BETWEEN 1 AND 4000000);

-- Six fixed electrode channels. Experiment fields stay NULL until someone enters them.
INSERT INTO "pots" ("id", "number")
VALUES (1, 1), (2, 2), (3, 3), (4, 4), (5, 5), (6, 6);

-- Prisma connects as the table owner. Everyone else, including the Supabase
-- Data API roles, gets no policy and no grant.
ALTER TABLE "pots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "weight_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lab_results" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "lab_parameters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "experiment_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "experiment_create_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "editor_login_attempts" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    "pots", "weight_entries", "lab_results", "lab_parameters",
    "experiment_assets", "experiment_create_receipts", "editor_login_attempts"
FROM PUBLIC;

DO $$
DECLARE
    role_name TEXT;
BEGIN
    FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
    LOOP
        EXECUTE format(
            'REVOKE ALL ON TABLE "pots", "weight_entries", "lab_results", "lab_parameters", '
            '"experiment_assets", "experiment_create_receipts", "editor_login_attempts" FROM %I',
            role_name
        );
    END LOOP;
END
$$;

COMMIT;

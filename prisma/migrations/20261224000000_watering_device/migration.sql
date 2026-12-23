-- Additive only: existing tables and rows are not changed.
BEGIN;

ALTER TYPE "CreateReceiptKind" ADD VALUE 'WATERING';
ALTER TYPE "CreateReceiptKind" ADD VALUE 'PUMP_CALIBRATION';

CREATE TABLE "waterings" (
    "id" UUID NOT NULL,
    "potId" SMALLINT NOT NULL,
    "wateredAt" TIMESTAMPTZ(3) NOT NULL,
    "actualMl" DECIMAL(9,2) NOT NULL,
    "pumpSeconds" DECIMAL(8,2),
    "beforeWeightG" DECIMAL(9,2),
    "afterWeightG" DECIMAL(9,2),
    "beforeMoisturePct" DECIMAL(5,2),
    "afterMoisturePct" DECIMAL(5,2),
    "wateredBy" VARCHAR(80) NOT NULL,
    "note" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "waterings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pump_calibrations" (
    "id" UUID NOT NULL,
    "measuredAt" TIMESTAMPTZ(3) NOT NULL,
    "seconds" DECIMAL(8,2) NOT NULL,
    "milliliters" DECIMAL(9,2) NOT NULL,
    "measuredBy" VARCHAR(80) NOT NULL,
    "note" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pump_calibrations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "device_status" (
    "deviceId" VARCHAR(64) NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL,
    "statusAt" TIMESTAMPTZ(3),
    "wifiRssi" SMALLINT,
    "sdOk" BOOLEAN,
    "tankOk" BOOLEAN,
    "uptimeSeconds" INTEGER,
    "pendingSamples" INTEGER,

    CONSTRAINT "device_status_pkey" PRIMARY KEY ("deviceId")
);

CREATE INDEX "waterings_potId_wateredAt_id_idx" ON "waterings"("potId", "wateredAt" DESC, "id" DESC);
CREATE INDEX "waterings_wateredAt_id_idx" ON "waterings"("wateredAt" DESC, "id" DESC);
CREATE INDEX "pump_calibrations_measuredAt_id_idx" ON "pump_calibrations"("measuredAt" DESC, "id" DESC);

ALTER TABLE "waterings" ADD CONSTRAINT "waterings_potId_fkey" FOREIGN KEY ("potId") REFERENCES "pots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Postgres orders NaN above every number, so it is excluded by name.
ALTER TABLE "waterings"
    ADD CONSTRAINT "waterings_actualMl_check" CHECK ("actualMl" > 0 AND "actualMl" <> 'NaN'),
    ADD CONSTRAINT "waterings_pumpSeconds_check" CHECK ("pumpSeconds" > 0 AND "pumpSeconds" <> 'NaN'),
    ADD CONSTRAINT "waterings_beforeWeightG_check" CHECK ("beforeWeightG" > 0 AND "beforeWeightG" <> 'NaN'),
    ADD CONSTRAINT "waterings_afterWeightG_check" CHECK ("afterWeightG" > 0 AND "afterWeightG" <> 'NaN'),
    ADD CONSTRAINT "waterings_beforeMoisturePct_check" CHECK ("beforeMoisturePct" BETWEEN 0 AND 100),
    ADD CONSTRAINT "waterings_afterMoisturePct_check" CHECK ("afterMoisturePct" BETWEEN 0 AND 100),
    ADD CONSTRAINT "waterings_version_check" CHECK ("version" >= 1);

ALTER TABLE "pump_calibrations"
    ADD CONSTRAINT "pump_calibrations_seconds_check" CHECK ("seconds" > 0 AND "seconds" <> 'NaN'),
    ADD CONSTRAINT "pump_calibrations_milliliters_check" CHECK ("milliliters" > 0 AND "milliliters" <> 'NaN'),
    ADD CONSTRAINT "pump_calibrations_version_check" CHECK ("version" >= 1);

ALTER TABLE "device_status"
    ADD CONSTRAINT "device_status_uptimeSeconds_check" CHECK ("uptimeSeconds" >= 0),
    ADD CONSTRAINT "device_status_pendingSamples_check" CHECK ("pendingSamples" >= 0);

-- As in phase 1: Prisma connects as the owner, nobody else gets access.
ALTER TABLE "waterings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pump_calibrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "device_status" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "waterings", "pump_calibrations", "device_status" FROM PUBLIC;

DO $$
DECLARE
    role_name TEXT;
BEGIN
    FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')
    LOOP
        EXECUTE format('REVOKE ALL ON TABLE "waterings", "pump_calibrations", "device_status" FROM %I', role_name);
    END LOOP;
END
$$;

COMMIT;

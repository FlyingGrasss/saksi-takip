-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "readings" (
    "id" BIGSERIAL NOT NULL,
    "deviceId" TEXT NOT NULL DEFAULT 'esp32-main',
    "sampleId" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "soilTempC" DOUBLE PRECISION,
    "soilMoisture" DOUBLE PRECISION,
    "airTempC" DOUBLE PRECISION,
    "airHumidity" DOUBLE PRECISION,
    "electrodeMv" DOUBLE PRECISION[],

    CONSTRAINT "readings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "readings_deviceId_recordedAt_idx" ON "readings"("deviceId", "recordedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "readings_deviceId_sampleId_key" ON "readings"("deviceId", "sampleId");


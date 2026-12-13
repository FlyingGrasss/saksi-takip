export type Reading = {
  recordedAt: string;
  soilTempC: number | null;
  soilMoisture: number | null;
  airTempC: number | null;
  airHumidity: number | null;
  /** Six electrode pairs, millivolts. Index 0 = pot 1. */
  electrodeMv: number[];
};

export type RangeMinutes = 60 | 360 | 1440 | 10080;

export type Snapshot = {
  mode: "demo" | "live";
  deviceId: string;
  /** Width of one series bucket in minutes. */
  bucketMinutes: number;
  /** Oldest to newest. */
  readings: Reading[];
  latest: Reading | null;
  lastSeenSeconds: number | null;
};

export type PotAlert = {
  key: string;
  title: string;
  detail: string;
  severity: "warning" | "danger";
};

export type IngestPayload = {
  deviceId?: string;
  sampleId?: string;
  recordedAt?: string | null;
  soilTempC?: number | null;
  soilMoisture?: number | null;
  airTempC?: number | null;
  airHumidity?: number | null;
  electrodeMv: number[];
};

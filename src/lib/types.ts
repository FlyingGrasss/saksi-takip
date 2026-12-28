export type Reading = {
  recordedAt: string;
  soilTempC: number | null;
  soilMoisture: number | null;
  airTempC: number | null;
  airHumidity: number | null;
  /** Six electrode pairs, millivolts. Index 0 = pot 1. */
  electrodeMv: number[];
};

export type SensorKey = "soilTempC" | "soilMoisture" | "airTempC" | "airHumidity";

export type StampedValue = { value: number; at: string };

/** The newest valid raw value of each metric, with its own measurement time. */
export type LastValid = Record<SensorKey, StampedValue | null> & {
  electrodeMv: (StampedValue | null)[];
};

export type RangeMinutes = 1 | 5 | 10 | 30 | 60 | 360 | 1440 | 10080;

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

/** What the firmware reports about itself. Null means not fitted or not known. */
export type DeviceStatusReport = {
  wifiRssi: number | null;
  sdOk: boolean | null;
  tankOk: boolean | null;
  uptimeSeconds: number;
  pendingSamples: number;
};

export type DeviceState =
  | { status: "error" }
  /** The device has not been seen yet. */
  | { status: "none" }
  | {
      status: "ready";
      /** Since the last request of any kind, by server time. */
      lastSeenSeconds: number;
      /** Since the values below were reported; null when they never were. */
      statusSeconds: number | null;
      wifiRssi: number | null;
      sdOk: boolean | null;
      tankOk: boolean | null;
      uptimeSeconds: number | null;
      pendingSamples: number | null;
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
  status?: DeviceStatusReport;
};

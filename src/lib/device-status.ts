import "server-only";

import { safeErrorCode } from "@/lib/experiment/pots";
import { deviceId as configuredDeviceId } from "@/lib/readings";
import type { DeviceState, DeviceStatusReport, Snapshot } from "@/lib/types";

// The status is secondary: a slow query may not use up the device's 2.5 s HTTP
// timeout or hold back the readings on the panel.
const WRITE_TIMEOUT_MS = 1_000;
const READ_TIMEOUT_MS = 2_000;

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("Device status query timed out.");
      error.name = "TimeoutError";
      reject(error);
    }, ms);
  });

  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function writeStatus(
  deviceId: string,
  receivedAt: Date,
  report: DeviceStatusReport | undefined,
): Promise<void> {
  const { prisma } = await import("@/lib/db");
  // Without a report only the time changes; a reported null does overwrite.
  const data = { lastSeenAt: receivedAt, ...(report && { ...report, statusAt: receivedAt }) };
  // The time condition keeps a late, older request from replacing newer values.
  const updateIfNewer = () =>
    prisma.deviceStatus.updateMany({
      where: { deviceId, lastSeenAt: { lte: receivedAt } },
      data,
    });

  if ((await updateIfNewer()).count > 0) return;

  try {
    await prisma.deviceStatus.create({ data: { deviceId, ...data } });
  } catch (error) {
    if (safeErrorCode(error) !== "P2002") throw error;
    // The row is newer than this request, or another request just created it.
    await updateIfNewer();
  }
}

/** Never throws: a stored reading must still be acknowledged. */
export async function recordDeviceStatus(
  deviceId: string,
  receivedAt: Date,
  report: DeviceStatusReport | undefined,
): Promise<void> {
  try {
    await withTimeout(writeStatus(deviceId, receivedAt, report), WRITE_TIMEOUT_MS);
  } catch (error) {
    console.error("[api/ingest] device status write failed", { code: safeErrorCode(error) });
  }
}

async function readStatus(): Promise<DeviceState> {
  const { prisma } = await import("@/lib/db");
  const row = await prisma.deviceStatus.findUnique({
    where: { deviceId: configuredDeviceId() },
  });
  if (!row) return { status: "none" };

  const secondsSince = (time: Date) => Math.max(0, (Date.now() - time.getTime()) / 1000);
  return {
    status: "ready",
    lastSeenSeconds: secondsSince(row.lastSeenAt),
    statusSeconds: row.statusAt && secondsSince(row.statusAt),
    wifiRssi: row.wifiRssi,
    sdOk: row.sdOk,
    tankOk: row.tankOk,
    uptimeSeconds: row.uptimeSeconds,
    pendingSamples: row.pendingSamples,
  };
}

/** Null in the demo view. Never throws, so the readings do not depend on it. */
export async function loadDeviceState(mode: Snapshot["mode"]): Promise<DeviceState | null> {
  if (mode === "demo") return null;
  try {
    return await withTimeout(readStatus(), READ_TIMEOUT_MS);
  } catch (error) {
    console.error("[panel] device status read failed", { code: safeErrorCode(error) });
    return { status: "error" };
  }
}

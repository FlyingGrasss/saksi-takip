import type { PrismaClient } from "@/generated/prisma/client";
import { deviceId } from "@/lib/readings";
import { encodeCsv } from "./csv";
import { RAW_MAX_ROWS } from "./period";
import type { Cell } from "./table";

const QUERY_TIMEOUT_MS = 8_000;
const CHANNELS = [1, 2, 3, 4, 5, 6];

const COLUMNS = [
  "kaynak",
  "kayit_no",
  "cihaz",
  "ornek_kimligi",
  "zaman_istanbul",
  "zaman_utc",
  "toprak_sicakligi_c",
  "toprak_nemi_yuzde",
  "hava_sicakligi_c",
  "hava_nemi_yuzde",
  ...CHANNELS.map((channel) => `kanal_${channel}_mv`),
];

/** Every stored sample in [start, end), oldest first; null when there are too many. */
export async function readRawCsv(
  prisma: PrismaClient,
  { start, end }: { start: Date; end: Date },
): Promise<string | null> {
  const rows = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${QUERY_TIMEOUT_MS}`);
      return tx.reading.findMany({
        where: { deviceId: deviceId(), recordedAt: { gte: start, lt: end } },
        orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
        take: RAW_MAX_ROWS + 1,
      });
    },
    { maxWait: QUERY_TIMEOUT_MS, timeout: QUERY_TIMEOUT_MS + 2_000 },
  );
  if (rows.length > RAW_MAX_ROWS) return null;

  return encodeCsv(
    COLUMNS,
    rows.map((row): Cell[] => [
      "Cihaz",
      String(row.id),
      row.deviceId,
      row.sampleId,
      { time: row.recordedAt },
      row.recordedAt.toISOString(),
      row.soilTempC,
      row.soilMoisture,
      row.airTempC,
      row.airHumidity,
      ...CHANNELS.map((channel) => row.electrodeMv[channel - 1] ?? null),
    ]),
  );
}

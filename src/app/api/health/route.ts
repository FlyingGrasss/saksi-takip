import { connection } from "next/server";
import { jsonResponse } from "@/lib/http";

export async function GET(): Promise<Response> {
  await connection();

  return jsonResponse({
    ok: true,
    mode: "live",
    hasDatabase: Boolean(process.env.DATABASE_URL),
    hasIngestToken: Boolean(process.env.INGEST_TOKEN),
    time: new Date().toISOString(),
  });
}

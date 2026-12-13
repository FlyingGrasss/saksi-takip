import { connection } from "next/server";
import { jsonResponse } from "@/lib/http";
import { isDemoMode } from "@/lib/readings";

export async function GET(): Promise<Response> {
  await connection();

  return jsonResponse({
    ok: true,
    mode: isDemoMode() ? "demo" : "live",
    hasDatabase: Boolean(process.env.DATABASE_URL),
    hasIngestToken: Boolean(process.env.INGEST_TOKEN),
    time: new Date().toISOString(),
  });
}

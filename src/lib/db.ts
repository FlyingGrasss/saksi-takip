import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured");
  }

  const isLocal = /(^|@)(localhost|127\.0\.0\.1)[:/]/.test(connectionString);

  // The database time zone must stay UTC (Supabase's default): the adapter both
  // writes and reads timestamptz without its offset.
  const adapter = new PrismaPg({
    connectionString,
    // Supabase requires TLS. The pooler uses a managed certificate chain that
    // node-postgres does not verify by default, so encryption is enabled
    // without trusting the local CA store.
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
    max: 3,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 8_000,
  });

  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

// Daily Vercel cron target: keeps the free Supabase project from pausing.
export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    return new Response(null, { status: 204 });
  } catch {
    return new Response("Keepalive failed", { status: 500 });
  }
}

import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { DashboardLive } from "@/components/dashboard/dashboard-live";
import { DemoBanner, EmptyState, PageHeader } from "@/components/ui";
import { getSnapshot } from "@/lib/readings";
import { resolveViewMode } from "@/lib/view-mode";

// The panel always reflects the current request.

export const metadata: Metadata = {
  title: "Panel",
};

export default async function Page() {
  await connection();
  const snapshot = await getSnapshot(60, await resolveViewMode());

  return (
    <>
      <PageHeader title="Panel" description="6 saksı · son 1 saat" />
      {snapshot.mode === "demo" ? <DemoBanner /> : null}
      {snapshot.latest ? (
        <DashboardLive initialSnapshot={snapshot} />
      ) : (
        <EmptyState
          title="Henüz ölçüm yok"
          description="Cihaz bağlandığında elektrot gerilimleri ve sensör verileri burada görünür. Bağlantıyı kurmak için kurulum adımlarını izleyin."
        >
          <Link
            href="/setup"
            className="rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:border-[#a1a1aa]"
          >
            Kuruluma git
          </Link>
        </EmptyState>
      )}
    </>
  );
}

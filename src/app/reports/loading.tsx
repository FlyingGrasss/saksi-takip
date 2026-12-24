import { PageHeader } from "@/components/ui";

export default function ReportsLoading() {
  return (
    <div aria-busy="true">
      <PageHeader title="Raporlar" description="Günlük ve haftalık deney raporu" />
      <p role="status" className="sr-only">
        Rapor hazırlanıyor.
      </p>
      <div aria-hidden="true" className="space-y-6">
        <div className="h-36 rounded-xl border border-line bg-subtle" />
        <div className="h-64 rounded-xl border border-line bg-subtle" />
        <div className="h-64 rounded-xl border border-line bg-subtle" />
      </div>
    </div>
  );
}

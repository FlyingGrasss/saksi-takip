import { PageHeader } from "@/components/ui";

export default function CorrectionsLoading() {
  return (
    <div aria-busy="true">
      <PageHeader title="Düzeltme geçmişi" description="Düzenlenen ve silinen kayıtlar" />
      <p role="status" className="sr-only">
        Düzeltme geçmişi yükleniyor…
      </p>
      <div
        aria-hidden="true"
        className="h-96 rounded-xl border border-line bg-subtle motion-safe:animate-pulse"
      />
    </div>
  );
}

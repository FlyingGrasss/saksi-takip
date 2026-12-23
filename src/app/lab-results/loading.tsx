import { PageHeader } from "@/components/ui";

export default function LabResultsLoading() {
  return (
    <div aria-busy="true">
      <PageHeader title="Laboratuvar" description="Toprak analizi sonuçları" />
      <p role="status" className="sr-only">
        Laboratuvar sonuçları yükleniyor…
      </p>
      <div aria-hidden="true" className="space-y-4">
        {[0, 1, 2].map((item) => (
          <div
            key={item}
            className="h-28 rounded-xl border border-line bg-subtle motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

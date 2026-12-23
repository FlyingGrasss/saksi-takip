import { PageHeader } from "@/components/ui";

export default function AnalysisLoading() {
  return (
    <div aria-busy="true">
      <PageHeader title="Bilimsel analiz" />
      <p role="status" className="sr-only">
        Analiz yükleniyor.
      </p>
      <div aria-hidden="true" className="space-y-6">
        {[0, 1, 2].map((item) => (
          <div
            key={item}
            className="h-96 rounded-xl border border-line bg-subtle motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

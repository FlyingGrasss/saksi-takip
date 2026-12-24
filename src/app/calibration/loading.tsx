import { PageHeader } from "@/components/ui";

export default function CalibrationLoading() {
  return (
    <div aria-busy="true">
      <PageHeader title="Kalibrasyon" description="Denemeler, ortalamalar ve sapmalar" />
      <p role="status" className="sr-only">
        Kalibrasyon denemeleri yükleniyor…
      </p>
      <div aria-hidden="true" className="space-y-6">
        {[0, 1, 2].map((item) => (
          <div
            key={item}
            className="h-48 rounded-xl border border-line bg-subtle motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

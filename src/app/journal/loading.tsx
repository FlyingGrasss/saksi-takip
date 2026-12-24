import { PageHeader } from "@/components/ui";

export default function JournalLoading() {
  return (
    <div aria-busy="true">
      <PageHeader title="Günlük" description="Yapılacaklar, gözlemler ve günün ölçümleri" />
      <p role="status" className="sr-only">
        Günlük yükleniyor…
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

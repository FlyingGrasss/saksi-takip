import { PageHeader } from "@/components/ui";

export default function SettingsLoading() {
  return (
    <div aria-busy="true">
      <PageHeader title="Ayarlar" description="Deney takvimi, sınırlar ve cihaz bilgileri" />
      <p role="status" className="sr-only">
        Ayarlar yükleniyor.
      </p>
      <div className="space-y-6" aria-hidden="true">
        <div className="h-48 rounded-xl border border-line bg-subtle" />
        <div className="h-72 rounded-xl border border-line bg-subtle" />
      </div>
    </div>
  );
}

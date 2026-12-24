import { PageHeader } from "@/components/ui";

export default function NotificationsLoading() {
  return (
    <div aria-busy="true">
      <PageHeader title="Bildirimler" description="Saksıların ve cihazın şu anki durumu" />
      <p role="status" className="sr-only">
        Bildirimler yükleniyor.
      </p>
      <div className="space-y-6" aria-hidden="true">
        <div className="h-32 rounded-xl border border-line bg-subtle" />
        <div className="h-72 rounded-xl border border-line bg-subtle" />
      </div>
    </div>
  );
}

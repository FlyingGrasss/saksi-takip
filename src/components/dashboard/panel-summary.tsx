import Link from "next/link";
import { Card } from "@/components/ui";
import { formatTime } from "@/lib/format";
import type { Loaded } from "@/lib/notifications/evaluate";
import type { NotificationReport } from "@/lib/notifications/load";
import type { ExperimentSettingsDto } from "@/lib/settings/contracts";
import { experimentDay, experimentDayText } from "@/lib/settings/experiment-day";

const MAX_TITLES = 3;

export function ExperimentDayText({ settings }: { settings: Loaded<ExperimentSettingsDto> }) {
  if (!settings.ok) return <span className="text-danger">Deney günü yüklenemedi</span>;
  const day = experimentDay(settings.value, new Date());
  if (day.status === "running") return <>Gün {day.day}</>;
  if (day.status !== "not_set") return <>{experimentDayText(day)}</>;
  return (
    <Link href="/settings" className="underline underline-offset-2">
      {experimentDayText(day)}
    </Link>
  );
}

export function SummarySkeleton() {
  return <p className="text-sm text-muted">Bildirimler yükleniyor…</p>;
}

/** As of the page load; the 5 s poll does not repeat these queries. */
export async function NotificationSummary({ report }: { report: Promise<NotificationReport> }) {
  const { checkedAt, items } = await report;
  const alerts = items.filter((item) => item.state === "alert");
  const failed = items.some((item) => item.state === "error");
  const open = items.filter((item) => item.state === "unknown" || item.state === "unset").length;

  return (
    <div className="space-y-1 text-sm">
      {alerts.slice(0, MAX_TITLES).map((item) => (
        <p key={item.key} className="font-medium text-ink [overflow-wrap:anywhere]">
          {item.symbol ? <span aria-hidden="true">{item.symbol} </span> : null}
          {item.title}
        </p>
      ))}
      {alerts.length > MAX_TITLES ? (
        <p className="text-muted">ve {alerts.length - MAX_TITLES} uyarı daha</p>
      ) : null}
      {alerts.length === 0 && !failed ? <p className="text-ink">Uyarı yok</p> : null}
      {failed ? <p className="text-danger">Bazı durumlar yüklenemedi</p> : null}
      <p className="text-xs text-muted">
        {open > 0 ? `${open} durum bilinmiyor veya ayarlanmadı · ` : null}
        {formatTime(checkedAt)} itibarıyla
      </p>
    </div>
  );
}

export function PanelSummary({
  settings,
  children,
}: {
  settings: Loaded<ExperimentSettingsDto>;
  children: React.ReactNode;
}) {
  return (
    <Card className="mb-4 grid gap-4 px-4 py-4 sm:grid-cols-[auto_1fr] sm:gap-8 sm:px-5">
      <div>
        <h2 className="text-xs font-medium text-muted">Deney günü</h2>
        <p className="mt-1 text-sm font-semibold text-ink">
          <ExperimentDayText settings={settings} />
        </p>
      </div>
      <div className="min-w-0">
        <div className="mb-1 flex items-baseline justify-between gap-3">
          <h2 className="text-xs font-medium text-muted">Bildirimler</h2>
          <Link
            href="/notifications"
            className="shrink-0 text-xs font-medium text-ink underline underline-offset-2"
          >
            Tüm bildirimler
          </Link>
        </div>
        {children}
      </div>
    </Card>
  );
}

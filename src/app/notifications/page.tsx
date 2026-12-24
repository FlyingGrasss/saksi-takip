import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { formatWeighTime } from "@/app/pots/[id]/forms";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";
import type { Notification, NotificationState } from "@/lib/notifications/evaluate";
import { loadNotifications } from "@/lib/notifications/load";
import { resolveViewMode } from "@/lib/view-mode";
import { RefreshButton } from "./refresh-button";

export const metadata: Metadata = { title: "Bildirimler" };

const STATES: Record<
  NotificationState,
  { label: string; tone: "warn" | "ok" | "neutral" | "danger" }
> = {
  alert: { label: "Uyarı", tone: "warn" },
  ok: { label: "Normal", tone: "ok" },
  info: { label: "Bilgi", tone: "neutral" },
  unset: { label: "ayarlanmadı", tone: "neutral" },
  unknown: { label: "Bilinmiyor", tone: "neutral" },
  error: { label: "Yüklenemedi", tone: "danger" },
};

function Item({ item }: { item: Notification }) {
  const state = STATES[item.state];
  return (
    <li className="px-4 py-3 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-sm font-medium text-ink [overflow-wrap:anywhere]">
          {item.symbol ? <span aria-hidden="true">{item.symbol} </span> : null}
          {item.title}
        </h3>
        <Pill tone={state.tone} className="shrink-0">
          {state.label}
        </Pill>
      </div>
      <div className="mt-1 space-y-0.5 text-xs text-muted [overflow-wrap:anywhere]">
        {item.evidence.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {item.at ? (
          <p className="tabular">
            Zaman: <time dateTime={item.at}>{formatWeighTime(item.at)}</time>
          </p>
        ) : null}
      </div>
      {item.link ? (
        <Link
          href={item.link.href}
          className="mt-1.5 inline-block text-xs font-medium text-ink underline underline-offset-2"
        >
          {item.link.label}
        </Link>
      ) : null}
    </li>
  );
}

function Group({ title, items }: { title: string; items: Notification[] }) {
  if (items.length === 0) return null;
  return (
    <Card>
      <h2 className="border-b border-line px-4 py-3 text-sm font-semibold text-ink sm:px-5">
        {title} ({items.length})
      </h2>
      <ul className="divide-y divide-line">
        {items.map((item) => (
          <Item key={item.key} item={item} />
        ))}
      </ul>
    </Card>
  );
}

export default async function NotificationsPage() {
  await connection();
  const mode = await resolveViewMode();
  const title = "Bildirimler";
  const description = "Saksıların ve cihazın şu anki durumu";

  if (mode === "demo") {
    return (
      <div>
        <PageHeader title={title} description={description} />
        <EmptyState
          title="Demo görünümündesiniz"
          description="Bildirimler yalnızca canlı görünümde gösterilir. Demo için örnek bildirim üretilmez."
        />
      </div>
    );
  }

  const { checkedAt, items } = await loadNotifications();
  const pick = (...states: NotificationState[]) =>
    items.filter((item) => states.includes(item.state));
  const errors = pick("error");
  const alerts = pick("alert");

  return (
    <div>
      <PageHeader title={title} description={description}>
        <RefreshButton />
      </PageHeader>
      <p className="mb-4 text-xs text-muted">
        Hesaplanma zamanı: <time dateTime={checkedAt}>{formatWeighTime(checkedAt)}</time>
      </p>
      {errors.length > 0 ? (
        <p
          role="alert"
          className="mb-4 rounded-xl border border-danger-line bg-danger-surface px-4 py-3 text-sm text-danger"
        >
          Bazı durumlar yüklenemedi. Yenile düğmesiyle tekrar deneyin.
        </p>
      ) : null}
      <div className="space-y-6">
        <Group title="Yüklenemeyenler" items={errors} />
        <Group title="Uyarılar" items={alerts} />
        {alerts.length === 0 && errors.length === 0 ? (
          <p className="text-sm text-muted">
            Şu anda uyarı yok. Bilinmeyen ve ayarlanmamış durumlar aşağıdadır.
          </p>
        ) : null}
        <Group title="Bilinmeyen veya ayarlanmamış" items={pick("unknown", "unset")} />
        <Group title="Diğer durumlar" items={pick("ok", "info")} />
      </div>
    </div>
  );
}

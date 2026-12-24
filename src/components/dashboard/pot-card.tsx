import { Sparkline } from "@/components/chart";
import { Pill } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDateTime, formatMv } from "@/lib/format";
import { POTS } from "@/lib/pots";
import type { Snapshot, StampedValue } from "@/lib/types";
import Link from "next/link";
import { channelExtent, channelValue, finiteChannelValues, NO_DATA } from "./helpers";
import type { PotProfile, PotProfiles } from "./profiles";

type Pot = (typeof POTS)[number];

function ProfileRows({ profile }: { profile: PotProfile }) {
  const rows = [
    ["Deney grubu", profile.group],
    ["Güncel ağırlık", profile.currentWeight],
    ["Tartım zamanı", profile.lastWeighedAt],
    ["Hedef ağırlık", profile.targetWeight],
    ["Tahmini su eksiği", profile.waterDeficit],
  ] as const;

  return (
    <dl className="mt-3 space-y-1.5 border-t border-line pt-3 text-xs">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="shrink-0 text-muted">{label}</dt>
          <dd className="tabular min-w-0 text-right font-medium text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PotCard({
  pot,
  snapshot,
  lastMv,
  pots,
}: {
  pot: Pot;
  snapshot: Snapshot;
  /** The newest valid voltage; older than the snapshot when that has none. */
  lastMv: StampedValue | null;
  pots: PotProfiles;
}) {
  const { latest, readings } = snapshot;
  const channel = pot.index + 1;
  const demo = pots.status === "demo";
  const profile =
    pots.status === "ready" ? (pots.items.find((item) => item.id === channel) ?? null) : null;
  // A failed read leaves the real label unknown, so only the channel is shown.
  const title = demo ? pot.name : (profile?.title ?? `Elektrot kanalı ${channel}`);

  const values = finiteChannelValues(readings, pot.index);
  const mv = channelValue(latest, pot.index);
  const extent = channelExtent(readings, pot.index);

  return (
    <Link
      href={`/pots/${channel}`}
      className={cn(
        "flex min-w-0 flex-col rounded-xl border border-line bg-surface p-4 transition-colors hover:border-line-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
        demo && "border-dashed",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{title}</p>
          {profile ? (
            <p className="mt-0.5 text-[11px] text-muted">
              Saksı no {profile.number} · Elektrot kanalı {channel}
            </p>
          ) : null}
        </div>
        {demo ? <Pill tone="neutral">Demo</Pill> : null}
      </div>

      <div className="mt-4 flex items-end justify-between gap-3">
        <p className="flex items-baseline gap-1">
          <span className="tabular text-2xl font-semibold tracking-tight text-ink">
            {lastMv ? formatMv(lastMv.value) : NO_DATA}
          </span>
          {lastMv ? <span className="text-xs font-medium text-muted">mV</span> : null}
        </p>
        <Sparkline
          values={values}
          color={pot.color}
          label={`${title} elektrot gerilimi, son 1 saat, milivolt`}
          className="shrink-0"
        />
      </div>

      {lastMv ? (
        <p className="tabular mt-2 text-[11px] text-muted">
          {/* The device sends exactly 0 for a channel it could not read. */}
          {mv === null
            ? "Şu an okunamıyor. Son geçerli değer: "
            : mv === 0
              ? "Elektrot okunamadı: "
              : "Ölçüm: "}
          {formatDateTime(lastMv.at)}
        </p>
      ) : null}

      {profile ? <ProfileRows profile={profile} /> : null}
      {pots.status === "error" ? (
        <p className="mt-3 border-t border-line pt-3 text-xs text-danger">
          Ağırlık bilgisi yüklenemedi
        </p>
      ) : null}

      <p className="mt-3 border-t border-line pt-2 text-[11px] text-muted">
        {extent
          ? `${formatMv(extent.min)}–${formatMv(extent.max)} mV · son 1 saat`
          : "Son 1 saatte kayıt yok"}
      </p>
    </Link>
  );
}

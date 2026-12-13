import { Sparkline } from "@/components/chart";
import { Pill } from "@/components/ui";
import { formatMv } from "@/lib/format";
import { POTS } from "@/lib/pots";
import { potStatus, STATUS_LABELS } from "@/lib/thresholds";
import type { Reading } from "@/lib/types";
import Link from "next/link";
import { channelExtent, finiteChannelValues } from "./helpers";

type Pot = (typeof POTS)[number];

export function PotCard({ pot, readings }: { pot: Pot; readings: Reading[] }) {
  const values = finiteChannelValues(readings, pot.index);
  const mv = values.length > 0 ? values[values.length - 1] : null;
  const extent = channelExtent(readings, pot.index);
  const status = mv === null ? null : potStatus(pot.index, mv);

  return (
    <Link
      href={`/pots/${pot.index + 1}`}
      className="flex flex-col rounded-xl border border-line bg-surface p-4 transition-colors hover:border-[#a1a1aa] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink">{pot.name}</span>
        {status ? (
          <Pill tone={status === "ok" ? "ok" : "warn"}>{STATUS_LABELS[status]}</Pill>
        ) : (
          <Pill tone="neutral">Veri yok</Pill>
        )}
      </div>

      <div className="mt-4 flex items-end justify-between gap-3">
        <p className="flex items-baseline gap-1">
          <span className="tabular text-2xl font-semibold tracking-tight text-ink">
            {formatMv(mv)}
          </span>
          <span className="text-xs font-medium text-muted">mV</span>
        </p>
        <Sparkline
          values={values}
          color={pot.color}
          label={`${pot.name} elektrot gerilimi, son 1 saat, milivolt`}
          className="shrink-0"
        />
      </div>

      <p className="mt-3 border-t border-line pt-2 text-[11px] text-muted">
        {extent
          ? `${formatMv(extent.min)}–${formatMv(extent.max)} mV · son 1 saat`
          : "Son 1 saatte kayıt yok"}
      </p>
    </Link>
  );
}

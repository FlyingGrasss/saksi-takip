import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function Card({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border border-line bg-surface", className)}>
      {children}
    </section>
  );
}

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-ink sm:text-2xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-xl text-sm text-muted">{description}</p>
        ) : null}
      </div>
      {children ? <div className="flex items-center gap-2">{children}</div> : null}
    </header>
  );
}

export function Stat({
  label,
  value,
  unit,
  hint,
}: {
  label: string;
  value: string;
  unit?: string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-3.5">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1.5 flex items-baseline gap-1">
        <span className="tabular text-2xl font-semibold tracking-tight text-ink">
          {value}
        </span>
        {unit ? <span className="text-xs font-medium text-muted">{unit}</span> : null}
      </p>
      {hint ? <p className="mt-1 text-[11px] text-muted">{hint}</p> : null}
    </div>
  );
}

type PillTone = "neutral" | "ok" | "warn" | "danger" | "live";

const pillTones: Record<PillTone, string> = {
  neutral: "border-line bg-subtle text-muted",
  ok: "border-ok-line bg-ok-surface text-ok",
  warn: "border-warn-line bg-warn-surface text-warn",
  danger: "border-danger-line bg-danger-surface text-danger",
  live: "border-ok-line bg-ok-surface text-ok",
};

export function Pill({
  tone = "neutral",
  children,
  className,
}: {
  tone?: PillTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium",
        pillTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function LiveDot({ stale = false }: { stale?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-1.5 rounded-full",
        stale ? "bg-line-hover" : "bg-ok motion-safe:animate-pulse",
      )}
    />
  );
}

export function EmptyState({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-line-strong bg-subtle px-6 py-10 text-center">
      <h2 className="text-sm font-semibold text-ink">{title}</h2>
      <p className="mx-auto mt-1 max-w-sm text-sm text-muted">{description}</p>
      {children ? <div className="mt-4 flex justify-center gap-2">{children}</div> : null}
    </div>
  );
}

export function DemoBanner() {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-info-line bg-info-surface px-4 py-3">
      <p className="text-sm text-info">
        <span className="font-medium">Demo verisi.</span> Cihaz bağlanınca canlı ölçümler
        görünür.
      </p>
      <Link
        href="/setup"
        className="text-sm font-medium text-info-link underline underline-offset-2"
      >
        Kuruluma bak
      </Link>
    </div>
  );
}

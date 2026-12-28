import Link from "next/link";
import { cn } from "@/lib/cn";
import { RANGE_OPTIONS } from "@/lib/format";
import type { RangeMinutes } from "@/lib/types";

/**
 * Reads the `minutes` search param, accepting only the ranges in
 * RANGE_OPTIONS. Unknown or repeated values fall back safely.
 */
export function parseRangeMinutes(
  value: string | string[] | undefined,
  fallback: RangeMinutes = 60,
): RangeMinutes {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return fallback;
  const parsed = Number(raw);
  const match = RANGE_OPTIONS.find((option) => option.minutes === parsed);
  return match ? match.minutes : fallback;
}

export function RangeTabs({
  active,
  basePath,
  className,
}: {
  active: RangeMinutes;
  basePath: string;
  className?: string;
}) {
  return (
    <nav
      aria-label="Zaman aralığı"
      className={cn(
        // Capped to the page width, so on phones the strip scrolls and not the page.
        "flex w-full max-w-[calc(100vw-2rem)] items-center gap-0.5 overflow-x-auto rounded-xl border border-line bg-subtle p-0.5 sm:inline-flex sm:w-auto",
        className,
      )}
    >
      {RANGE_OPTIONS.map((option) => {
        const isActive = option.minutes === active;
        return (
          <Link
            key={option.minutes}
            href={`${basePath}?minutes=${option.minutes}`}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "flex-1 whitespace-nowrap rounded-[9px] border px-1.5 py-1.5 text-center text-xs font-medium transition-colors sm:flex-none sm:px-3",
              isActive
                ? "border-line bg-surface text-ink"
                : "border-transparent text-muted hover:text-ink",
            )}
          >
            {option.label}
          </Link>
        );
      })}
    </nav>
  );
}

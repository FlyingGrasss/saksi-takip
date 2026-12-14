"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { cn } from "@/lib/cn";
import { VIEW_COOKIE } from "@/lib/view-cookie";

type ViewMode = "demo" | "live";

const options: Array<{ mode: ViewMode; cookie: string; label: string }> = [
  { mode: "demo", cookie: "demo", label: "Demo" },
  { mode: "live", cookie: "canli", label: "Canlı" },
];

function writeViewCookie(value: string) {
  document.cookie = `${VIEW_COOKIE}=${value}; path=/; max-age=31536000; samesite=lax`;
}

export function ModeToggle({ mode, canLive }: { mode: ViewMode; canLive: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  if (!canLive) {
    return null;
  }

  const choose = (cookie: string) => {
    writeViewCookie(cookie);
    startTransition(() => router.refresh());
  };

  return (
    <div
      role="group"
      aria-label="Veri görünümü"
      aria-busy={pending}
      className="flex items-center rounded-lg border border-line p-0.5"
    >
      {options.map((option) => {
        const active = option.mode === mode;
        return (
          <button
            key={option.mode}
            type="button"
            onClick={() => choose(option.cookie)}
            aria-pressed={active}
            className={cn(
              "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
              active
                ? "bg-subtle text-ink"
                : "text-muted hover:text-ink",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { AlertIcon } from "@/components/icons";

export function ProfilesError() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div
      role="alert"
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#f3cfcf] bg-[#fdf2f2] px-3 py-2"
    >
      <p className="flex min-w-0 items-start gap-2 text-xs text-[#b91c1c]">
        <AlertIcon className="mt-0.5 size-3.5 shrink-0" />
        Saksı profilleri ve ağırlıklar yüklenemedi. Sensör verileri çalışmaya devam ediyor.
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => router.refresh())}
        className="rounded-md border border-[#f3cfcf] bg-surface px-2.5 py-1 text-xs font-medium text-[#b91c1c] transition-colors hover:border-[#b91c1c] disabled:opacity-60"
      >
        {pending ? "Yükleniyor…" : "Yeniden dene"}
      </button>
    </div>
  );
}

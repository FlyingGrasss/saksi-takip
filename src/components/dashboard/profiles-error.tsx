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
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-line bg-danger-surface px-3 py-2"
    >
      <p className="flex min-w-0 items-start gap-2 text-xs text-danger">
        <AlertIcon className="mt-0.5 size-3.5 shrink-0" />
        Saksı profilleri ve ağırlıklar yüklenemedi. Sensör verileri çalışmaya devam ediyor.
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => router.refresh())}
        className="rounded-md border border-danger-line bg-surface px-2.5 py-1 text-xs font-medium text-danger transition-colors hover:border-danger disabled:opacity-60"
      >
        {pending ? "Yükleniyor…" : "Yeniden dene"}
      </button>
    </div>
  );
}

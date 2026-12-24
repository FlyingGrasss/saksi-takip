"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { secondaryButtonClass } from "@/components/form-classes";

/** A failed read is an error with a retry and must never look like an empty list. */
export function LoadError({ message }: { message: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 text-sm sm:px-5">
      <p role="alert" className="text-danger">
        {message}
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => router.refresh())}
        className={secondaryButtonClass}
      >
        {pending ? "Yükleniyor…" : "Tekrar dene"}
      </button>
    </div>
  );
}

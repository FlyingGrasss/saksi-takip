"use client";

import { useId, useState, type FormEvent } from "react";
import { inputClass, secondaryButtonClass } from "@/components/form-classes";
import { cn } from "@/lib/cn";

const TIMEOUT_MS = 60_000;
const FAILED = "Dosya indirilemedi. Bağlantınızı kontrol edip tekrar deneyin.";

/** Fetched first, so a refusal shows its message here instead of a page of JSON. */
async function download(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      const message = body && typeof body === "object" && "message" in body ? body.message : null;
      return typeof message === "string" ? message : FAILED;
    }
    const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await response.blob());
    link.download = name ?? "rapor";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), TIMEOUT_MS);
    return null;
  } catch {
    return FAILED;
  }
}

function useDownload() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async (url: string) => {
    if (pending) return;
    setPending(true);
    setError(null);
    setError(await download(url));
    setPending(false);
  };
  return { pending, error, start };
}

export function DownloadButton({
  href,
  label,
  about,
  small = false,
}: {
  href: string;
  label: string;
  /** Added for screen readers when several buttons share one label. */
  about?: string;
  small?: boolean;
}) {
  const { pending, error, start } = useDownload();
  return (
    <span className="inline-flex flex-col gap-1" data-no-print>
      <button
        type="button"
        disabled={pending}
        onClick={() => void start(href)}
        className={cn(secondaryButtonClass, small && "text-xs")}
      >
        {about ? <span className="sr-only">{about}: </span> : null}
        {pending ? "Hazırlanıyor…" : label}
      </button>
      {error ? (
        <span role="alert" className="max-w-64 text-xs text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}

export function RawDownloadForm({ from, to, hours }: { from: string; to: string; hours: number }) {
  const { pending, error, start } = useDownload();
  const errorId = useId();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const query = new URLSearchParams({
      from: String(data.get("from")),
      to: String(data.get("to")),
    });
    void start(`/api/reports/raw?${query}`);
  };
  const field = {
    type: "datetime-local",
    required: true,
    "aria-describedby": error ? errorId : undefined,
    className: cn(inputClass, "h-11"),
  };
  return (
    <form onSubmit={submit} className="px-4 py-4 sm:px-5">
      <p className="text-sm text-muted">
        Cihazın kaydettiği her ölçüm, ortalama alınmadan. Tek seferde en fazla {hours} saat.
      </p>
      <div className="mt-3 grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="min-w-0 text-xs font-medium text-muted">
          Başlangıç (İstanbul)
          <input name="from" defaultValue={from} {...field} />
        </label>
        <label className="min-w-0 text-xs font-medium text-muted">
          Bitiş (İstanbul)
          <input name="to" defaultValue={to} {...field} />
        </label>
        <button type="submit" disabled={pending} className={cn(secondaryButtonClass, "h-11")}>
          {pending ? "Hazırlanıyor…" : "Ham veriyi indir (CSV)"}
        </button>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}

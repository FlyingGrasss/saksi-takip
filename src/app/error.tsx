"use client";

import Link from "next/link";

export default function Error({ retry }: { retry: () => void }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-line bg-surface px-6 py-10 text-center">
      <h1 className="text-lg font-semibold tracking-tight text-ink">
        Bir şeyler ters gitti
      </h1>
      <p className="mt-2 text-sm text-muted">
        Sayfa yüklenirken bir sorun oluştu. Birkaç saniye sonra yeniden
        deneyebilirsiniz.
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={() => retry()}
          className="rounded-lg bg-ink px-3.5 py-2 text-sm font-medium text-on-ink transition-colors hover:bg-ink-hover"
        >
          Yeniden dene
        </button>
        <Link
          href="/"
          className="rounded-lg border border-line bg-surface px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:border-line-hover"
        >
          Panele dön
        </Link>
      </div>
    </div>
  );
}

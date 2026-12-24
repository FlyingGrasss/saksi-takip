import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Sayfa bulunamadı",
};

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-line bg-surface px-6 py-10 text-center">
      <h1 className="text-lg font-semibold tracking-tight text-ink">
        Sayfa bulunamadı
      </h1>
      <p className="mt-2 text-sm text-muted">
        Adres yanlış yazılmış olabilir ya da bu numarada bir saksı bulunmuyor
        (1–6).
      </p>
      <div className="mt-5 flex justify-center">
        <Link
          href="/"
          className="rounded-lg bg-ink px-3.5 py-2 text-sm font-medium text-on-ink transition-colors hover:bg-ink-hover"
        >
          Panele dön
        </Link>
      </div>
    </div>
  );
}

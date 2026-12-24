import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { formatWeighTime } from "@/app/pots/[id]/forms";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";
import {
  listCorrections,
  type CorrectionChange,
  type CorrectionDto,
  type CorrectionPage,
} from "@/lib/experiment/audit";
import { safeErrorCode } from "@/lib/experiment/pots";
import { parsePageParam } from "@/lib/experiment/weights";
import { resolveViewMode } from "@/lib/view-mode";

export const metadata: Metadata = { title: "Düzeltme geçmişi" };

const PATH = "/reports/corrections";
const linkClass =
  "inline-flex h-10 items-center rounded-lg border border-line bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:border-line-hover";

async function loadPage(page: number): Promise<CorrectionPage | null> {
  try {
    const { prisma } = await import("@/lib/db");
    return await listCorrections(prisma, page);
  } catch (error) {
    console.error("[reports/corrections] read failed", { code: safeErrorCode(error) });
    return null;
  }
}

function ChangeValue({ change, deleted }: { change: CorrectionChange; deleted: boolean }) {
  if (change.before === null) {
    return <span className="text-muted">{deleted ? "Silindi" : "Değiştirildi"}</span>;
  }
  if (change.after === null) return change.before;
  return (
    <>
      <span className="text-muted">
        <span className="sr-only">Önce: </span>
        {change.before}
      </span>
      <span aria-hidden="true"> → </span>
      <span>
        <span className="sr-only">, sonra: </span>
        {change.after}
      </span>
    </>
  );
}

function Correction({ entry }: { entry: CorrectionDto }) {
  const deleted = entry.action === "DELETE";
  return (
    <li className="px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 text-sm font-semibold text-ink">{entry.title}</h2>
        <Pill tone={deleted ? "danger" : "neutral"}>{deleted ? "Silindi" : "Düzenlendi"}</Pill>
      </div>
      <p className="mt-0.5 text-xs text-muted">
        <time dateTime={entry.changedAt}>{formatWeighTime(entry.changedAt)}</time>
      </p>
      <dl className="mt-2 space-y-1 text-sm">
        {entry.changes.map((change, index) => (
          <div key={index} className="flex flex-wrap gap-x-2 [overflow-wrap:anywhere]">
            <dt className="text-muted">{change.label}:</dt>
            <dd className="min-w-0 text-ink">
              <ChangeValue change={change} deleted={deleted} />
            </dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

export default async function CorrectionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const [params, mode] = await Promise.all([searchParams, resolveViewMode()]);
  const header = (
    <PageHeader title="Düzeltme geçmişi" description="Düzenlenen ve silinen kayıtlar" />
  );

  if (mode === "demo") {
    return (
      <div>
        {header}
        <EmptyState
          title="Demo görünümündesiniz"
          description="Düzeltme geçmişi yalnızca canlı görünümde gösterilir. Demo için örnek kayıt üretilmez."
        />
      </div>
    );
  }

  const result = await loadPage(parsePageParam(params.sayfa));
  if (!result) {
    return (
      <div>
        {header}
        <Card>
          <p role="alert" className="px-4 py-4 text-sm text-danger sm:px-5">
            Düzeltme geçmişi yüklenemedi. Sayfayı yenileyip tekrar deneyin.
          </p>
        </Card>
      </div>
    );
  }

  const { entries, page, pageCount } = result;
  return (
    <div>
      {header}
      {entries.length === 0 ? (
        <EmptyState
          title="Henüz düzeltme yok"
          description="Bir kayıt düzenlendiğinde veya silindiğinde burada görünür."
        />
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {entries.map((entry) => (
              <Correction key={entry.id} entry={entry} />
            ))}
          </ul>
          {pageCount > 1 ? (
            <nav
              aria-label="Düzeltme sayfaları"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm sm:px-5"
            >
              <p className="text-muted">
                Sayfa {page} / {pageCount}
              </p>
              <div className="flex gap-2">
                {page > 1 ? (
                  <Link href={`${PATH}?sayfa=${page - 1}`} className={linkClass}>
                    Daha yeni
                  </Link>
                ) : null}
                {page < pageCount ? (
                  <Link href={`${PATH}?sayfa=${page + 1}`} className={linkClass}>
                    Daha eski
                  </Link>
                ) : null}
              </div>
            </nav>
          ) : null}
        </Card>
      )}
      <p className="mt-4 text-xs text-muted">
        Değişiklikleri paylaşımlı editör hesabı yapar. Elle yazılan metinlerin (ad, not, yöntem
        gibi) eski ve yeni hâli burada gösterilmez, yalnızca değiştikleri belirtilir.
      </p>
    </div>
  );
}

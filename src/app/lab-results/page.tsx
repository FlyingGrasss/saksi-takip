import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { DownloadIcon } from "@/components/icons";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { cn } from "@/lib/cn";
import { getEditorSession } from "@/lib/editor/guard";
import { assetUrl, type LabResultDto } from "@/lib/experiment/contracts";
import {
  LAB_SAMPLES,
  formatLabDate,
  labListHref,
  labTableGroups,
  parseCursor,
  parseSample,
  sampleLabels,
  sampleOf,
  type LabSample,
  type SampleLabels,
} from "@/lib/experiment/lab";
import { LabResultActions, LabWorkspace } from "./lab-actions";
import { listLabResults, listPotNames } from "./server";
import { secondaryButton } from "./styles";

export const metadata: Metadata = {
  title: "Laboratuvar",
  description: "Toprak analizi sonuçları",
};

function SampleFilter({
  active,
  labels,
}: {
  active: LabSample | null;
  labels: SampleLabels;
}) {
  return (
    <nav aria-label="Numune filtresi" className="mb-4">
      <ul className="flex flex-wrap gap-2">
        {[null, ...LAB_SAMPLES].map((sample) => (
          <li key={sample ?? "all"} className="min-w-0">
            <Link
              href={labListHref(sample)}
              aria-current={sample === active ? "true" : undefined}
              className={cn(
                "inline-flex min-h-9 max-w-full items-center rounded-lg border px-3 py-1 text-xs font-medium transition-colors [overflow-wrap:anywhere]",
                sample === active
                  ? "border-ink bg-subtle text-ink"
                  : "border-line text-muted hover:border-line-hover hover:text-ink",
              )}
            >
              {sample ? labels[sample] : "Tümü"}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function ParameterTables({ result }: { result: LabResultDto }) {
  return labTableGroups(result.parameters).map((group) => (
    <table
      key={group.title}
      className="mt-4 w-full table-fixed border-collapse text-left text-xs [overflow-wrap:anywhere]"
    >
      <caption className="pb-1.5 text-left text-xs font-semibold text-ink">{group.title}</caption>
      <thead>
        <tr className="border-y border-line bg-subtle text-muted">
          <th scope="col" className="w-[34%] px-2 py-1.5 font-medium">
            Parametre
          </th>
          <th scope="col" className="w-[21%] px-2 py-1.5 font-medium">
            Değer
          </th>
          <th scope="col" className="w-[17%] px-2 py-1.5 font-medium">
            Birim
          </th>
          <th scope="col" className="px-2 py-1.5 font-medium">
            Yöntem
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {group.rows.map(({ key, label, measured }) => (
          <tr key={key} className="align-top">
            <th scope="row" className="px-2 py-1.5 font-normal text-ink">
              {label}
            </th>
            <td className="tabular px-2 py-1.5 text-ink">{measured.value}</td>
            <td className="px-2 py-1.5 text-muted">{measured.unit ?? "—"}</td>
            <td className="px-2 py-1.5 text-muted">{measured.method}</td>
          </tr>
        ))}
      </tbody>
    </table>
  ));
}

function LabResultCard({
  result,
  label,
  interpretation,
}: {
  result: LabResultDto;
  label: string;
  interpretation: string | null;
}) {
  return (
    <Card className="px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{label}</h3>
          <p className="mt-0.5 text-sm text-muted [overflow-wrap:anywhere]">
            {result.laboratoryName} ·{" "}
            <time dateTime={result.analysisDate}>{formatLabDate(result.analysisDate)}</time>
          </p>
        </div>
        {result.asset ? (
          // A plain link: route handlers do not take part in client navigation.
          <a href={assetUrl(result.asset)} download className={secondaryButton}>
            <DownloadIcon className="size-4 text-muted" />
            PDF raporu
          </a>
        ) : null}
      </div>
      {result.parameters.length > 0 ? (
        <details className="mt-2">
          <summary className="cursor-pointer py-1.5 text-sm font-medium text-ink">
            Parametreler ({result.parameters.length} ölçüm)
          </summary>
          <ParameterTables result={result} />
        </details>
      ) : (
        <p className="mt-2 py-1.5 text-sm font-medium text-ink">Parametreler (0 ölçüm)</p>
      )}
      {interpretation ? (
        <section className="mt-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h4 className="text-sm font-semibold text-ink">Toprak yorumu</h4>
            <p className="text-xs text-muted">Yapay zekâ yorumudur</p>
          </div>
          <p className="mt-1.5 max-w-prose text-sm leading-relaxed text-ink">{interpretation}</p>
        </section>
      ) : null}
    </Card>
  );
}

export default async function LabResultsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const query = await searchParams;
  const sample = parseSample(query.sample);
  const after = parseCursor(query.after);
  const [{ items, nextCursor, interpretations }, pots, editor] = await Promise.all([
    listLabResults(sample, after),
    listPotNames(),
    getEditorSession(),
  ]);
  const labels = sampleLabels(pots);

  return (
    <div>
      <PageHeader title="Laboratuvar" description="Toprak analizi sonuçları" />
      <LabWorkspace csrfToken={editor?.csrfToken ?? null} labels={labels}>
        <SampleFilter active={sample} labels={labels} />

        {items.length === 0 ? (
          <EmptyState
            title={after ? "Daha eski kayıt yok" : "Henüz sonuç yok"}
            description={
              sample
                ? `${labels[sample]} için gösterilecek laboratuvar sonucu yok.`
                : "Gösterilecek laboratuvar sonucu yok."
            }
          />
        ) : (
          <ul className="space-y-4">
            {items.map((result) => (
              <li key={result.id}>
                <LabResultCard
                  result={result}
                  label={labels[sampleOf(result.potId)]}
                  interpretation={interpretations.get(result.id) ?? null}
                />
                {editor ? <LabResultActions result={result} csrfToken={editor.csrfToken} /> : null}
              </li>
            ))}
          </ul>
        )}

        {after || nextCursor ? (
          <nav aria-label="Sayfalar" className="mt-6 flex flex-wrap justify-between gap-2">
            {after ? (
              <Link href={labListHref(sample)} className={secondaryButton}>
                En yeni sonuçlar
              </Link>
            ) : null}
            {nextCursor ? (
              <Link href={labListHref(sample, nextCursor)} className={cn(secondaryButton, "ml-auto")}>
                Daha eski sonuçlar
              </Link>
            ) : null}
          </nav>
        ) : null}
      </LabWorkspace>
    </div>
  );
}

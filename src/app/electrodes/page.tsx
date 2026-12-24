import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { formatCalendarDay } from "@/app/watering/forms";
import { ExperimentPhotoEditor } from "@/components/experiment-photo-editor";
import { Card, EmptyState, PageHeader, Pill } from "@/components/ui";
import type { PrismaClient } from "@/generated/prisma/client";
import { cn } from "@/lib/cn";
import {
  ELECTRODE_POSITIONS,
  massLoss,
  type ElectrodeDto,
  type ElectrodePosition,
} from "@/lib/electrodes/contracts";
import { listElectrodes } from "@/lib/electrodes/electrodes";
import { getEditorSession } from "@/lib/editor/guard";
import { getPotSummaries, parsePotId, safeErrorCode } from "@/lib/experiment/pots";
import { resolveViewMode } from "@/lib/view-mode";
import {
  AddElectrodeButton,
  ElectrodeActions,
  ReplaceElectrodeButton,
  type PotChoice,
} from "./electrode-editor";
import {
  dimensionsText,
  electrodesHref,
  formatMeasure,
  massLossText,
  potHeadingId,
} from "./forms";

export const metadata: Metadata = { title: "Elektrotlar" };

const NO_DATA = "Veri yok";
const POT_IDS = [1, 2, 3, 4, 5, 6];
const linkClass =
  "inline-flex h-10 items-center rounded-lg border border-line bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:border-line-hover";

async function load<T>(
  section: string,
  read: (prisma: PrismaClient) => Promise<T>,
): Promise<{ data: T } | null> {
  try {
    const { prisma } = await import("@/lib/db");
    return { data: await read(prisma) };
  } catch (error) {
    console.error(`[electrodes] ${section} read failed`, { code: safeErrorCode(error) });
    return null;
  }
}

export default async function ElectrodesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const [params, mode] = await Promise.all([searchParams, resolveViewMode()]);
  const title = "Elektrotlar";
  const description = "Takılı elektrotlar, kütle kaybı ve geçmiş";

  if (mode === "demo") {
    return (
      <div>
        <PageHeader title={title} description={description} />
        <EmptyState
          title="Demo görünümündesiniz"
          description="Elektrot kayıtları yalnızca canlı görünümde gösterilir. Demo için örnek kayıt üretilmez."
        />
      </div>
    );
  }

  const potId = typeof params.saksi === "string" ? parsePotId(params.saksi) : null;
  const [electrodes, pots, editor] = await Promise.all([
    load("list", (prisma) => listElectrodes(prisma, { potId })),
    load("pots", () => getPotSummaries()),
    getEditorSession(),
  ]);
  const csrfToken = editor?.csrfToken ?? null;

  // Without the pot rows the channel number still identifies each pot.
  const choices: PotChoice[] =
    pots?.data.map((pot) => ({ id: pot.id, label: pot.name ?? `${pot.number}. Saksı` })) ??
    POT_IDS.map((id) => ({ id, label: `Kanal ${id}` }));
  const shown = potId === null ? choices : choices.filter((pot) => pot.id === potId);

  return (
    <div>
      <PageHeader title={title} description={description}>
        {electrodes && csrfToken ? (
          <AddElectrodeButton pots={choices} defaultPotId={potId} csrfToken={csrfToken} />
        ) : null}
      </PageHeader>

      <nav aria-label="Saksı seçimi" className="mb-6 flex flex-wrap gap-2">
        {[{ id: null, label: "Tümü" }, ...choices].map((choice) => (
          <Link
            key={choice.id ?? "all"}
            href={electrodesHref(choice.id)}
            aria-current={choice.id === potId ? "page" : undefined}
            className={cn(linkClass, choice.id === potId && "border-ink")}
          >
            {choice.label}
          </Link>
        ))}
      </nav>

      {electrodes ? (
        <div className="space-y-6">
          {shown.map((pot) => (
            <PotElectrodes
              key={pot.id}
              pot={pot}
              pots={choices}
              entries={electrodes.data.filter((entry) => entry.potId === pot.id)}
              csrfToken={csrfToken}
            />
          ))}
          <p className="text-xs text-muted">
            A ve B yalnızca konum adıdır; hangisinin artı uç olduğunu göstermez. Notlar ve
            fotoğraflar herkese açıktır.
          </p>
        </div>
      ) : (
        <div
          role="alert"
          className="rounded-xl border border-danger-line bg-danger-surface px-4 py-4 text-sm text-danger"
        >
          <p>Elektrot kayıtları yüklenemedi.</p>
          {/* A plain link: a full load asks the database again. */}
          <a href={electrodesHref(potId)} className={cn(linkClass, "mt-3")}>
            Tekrar dene
          </a>
        </div>
      )}
    </div>
  );
}

type EntryProps = { potLabel: string; pots: PotChoice[]; csrfToken: string | null };

function PotElectrodes({
  pot,
  pots,
  entries,
  csrfToken,
}: {
  pot: PotChoice;
  pots: PotChoice[];
  entries: ElectrodeDto[];
  csrfToken: string | null;
}) {
  return (
    <Card>
      <div className="border-b border-line px-4 py-3 sm:px-5">
        <h2 id={potHeadingId(pot.id)} tabIndex={-1} className="text-sm font-semibold text-ink">
          {pot.label}
        </h2>
        <p className="mt-0.5 text-xs text-muted">Elektrot kanalı {pot.id}</p>
      </div>
      <div className="grid divide-y divide-line lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        {ELECTRODE_POSITIONS.map((position) => (
          <PositionElectrodes
            key={position}
            position={position}
            entries={entries.filter((entry) => entry.position === position)}
            potLabel={pot.label}
            pots={pots}
            csrfToken={csrfToken}
          />
        ))}
      </div>
    </Card>
  );
}

function PositionElectrodes({
  position,
  entries,
  ...shared
}: EntryProps & { position: ElectrodePosition; entries: ElectrodeDto[] }) {
  const current = entries.find((entry) => entry.replacedOn === null);
  const earlier = entries.filter((entry) => entry.replacedOn !== null);
  return (
    <section aria-label={`${shared.potLabel}, ${position} konumu`} className="min-w-0 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
          {position} konumu
          {current ? <Pill tone="ok">Takılı</Pill> : <Pill tone="neutral">Takılı elektrot yok</Pill>}
        </h3>
        {current && shared.csrfToken ? (
          <ReplaceElectrodeButton current={current} csrfToken={shared.csrfToken} />
        ) : null}
      </div>
      {current ? <Electrode key={current.id} entry={current} {...shared} /> : null}
      {earlier.length > 0 ? (
        <details className="mt-4 border-t border-line pt-3">
          <summary className="cursor-pointer py-1 text-sm font-medium text-ink">
            Önceki elektrotlar ({earlier.length})
          </summary>
          <ul className="divide-y divide-line">
            {earlier.map((entry) => (
              <li key={entry.id} className="py-4 last:pb-0">
                <Electrode entry={entry} {...shared} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function Electrode({ entry, potLabel, pots, csrfToken }: EntryProps & { entry: ElectrodeDto }) {
  const name = `${potLabel}, ${entry.position} konumu, ${entry.material}`;
  const grams = (value: string | null) =>
    value === null ? NO_DATA : `${formatMeasure(value)} g`;
  const rows: [string, ReactNode][] = [
    ["Malzeme", entry.material],
    ["Ölçüler", dimensionsText(entry)],
    [
      "Temas yüzey alanı",
      entry.contactAreaMm2 === null ? NO_DATA : `${formatMeasure(entry.contactAreaMm2)} mm²`,
    ],
    ["Başlangıç ağırlığı", grams(entry.startMassG)],
    ["Bitiş ağırlığı", grams(entry.endMassG)],
    ["Kütle değişimi", massLossText(massLoss(entry)) ?? "Bitiş ağırlığı girilmedi"],
    ["Takılma tarihi", formatCalendarDay(entry.fittedOn)],
    ...(entry.replacedOn
      ? [["Değiştirilme tarihi", formatCalendarDay(entry.replacedOn)] as [string, ReactNode]]
      : []),
  ];

  return (
    <div className="mt-3 space-y-4">
      <dl className="space-y-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3">
            <dt className="shrink-0 text-muted">{label}</dt>
            <dd className="tabular min-w-0 text-right font-medium text-ink [overflow-wrap:anywhere]">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="text-sm">
        <p className="text-muted">Oksitlenme notu</p>
        <p className="mt-0.5 whitespace-pre-line text-ink [overflow-wrap:anywhere]">
          {entry.oxidationNote ?? NO_DATA}
        </p>
      </div>
      <ExperimentPhotoEditor
        owner={{ kind: "electrode", id: entry.id }}
        version={entry.version}
        photos={entry.photos}
        label={name}
        csrfToken={csrfToken}
      />
      {csrfToken ? (
        <ElectrodeActions
          entry={entry}
          summary={`${name}, ${formatCalendarDay(entry.fittedOn)}`}
          pots={pots}
          csrfToken={csrfToken}
        />
      ) : null}
    </div>
  );
}

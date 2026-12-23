import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { WATERINGS_HEADING_ID, type PotOption } from "@/app/watering/forms";
import { WateringList } from "@/app/watering/sections";
import { AddWateringButton } from "@/app/watering/watering-editor";
import { Card, Pill, Stat } from "@/components/ui";
import {
  MOISTURE_GROUP_LABELS,
  assetUrl,
  type PotDto,
  type WeightEntryDto,
} from "@/lib/experiment/contracts";
import { waterDeficitMl } from "@/lib/experiment/water-deficit";
import type { WeightPage } from "@/lib/experiment/weights";
import type { PotWateringTotal, WateringPage } from "@/lib/watering/waterings";
import { WEIGHTS_HEADING_ID, formatAmount, formatWeighTime } from "./forms";
import { EditPotButton } from "./pot-editor";
import { AddWeightButton, WeightActions } from "./weight-editor";

const NO_DATA = "Veri yok";

const pageLinkClass =
  "inline-flex h-10 items-center rounded-lg border border-line bg-surface px-3.5 font-medium text-ink transition-colors hover:border-[#a1a1aa]";

/** The two lists page separately, so each link keeps the other list's page. */
const potPageHref = (potId: number, minutes: number, weightPage: number, wateringPage: number) =>
  `/pots/${potId}?minutes=${minutes}&tartim=${weightPage}&sulama=${wateringPage}`;

const withUnit = (value: string | null, unit: string) =>
  value === null ? NO_DATA : `${formatAmount(value)} ${unit}`;

function SectionHeader({
  title,
  id,
  children,
}: {
  title: string;
  id?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
      <h2 id={id} tabIndex={id ? -1 : undefined} className="text-sm font-semibold text-ink">
        {title}
      </h2>
      {children}
    </div>
  );
}

export function SectionError({ title, message }: { title: string; message: string }) {
  return (
    <Card>
      <SectionHeader title={title} />
      <p role="alert" className="px-4 py-4 text-sm text-[#b91c1c] sm:px-5">
        {message} Sayfayı yenileyip tekrar deneyin.
      </p>
    </Card>
  );
}

export function ProfileSection({
  pot,
  title,
  latest,
  csrfToken,
}: {
  pot: PotDto;
  title: string;
  latest: WeightEntryDto | null;
  csrfToken: string | null;
}) {
  const deficit = waterDeficitMl(pot.targetWeightG, latest?.grams);
  const weighed = latest ? `Son tartım: ${formatWeighTime(latest.measuredAt)}` : "Tartım kaydı yok";
  const weight = (value: string | null) => ({
    value: value === null ? NO_DATA : formatAmount(value),
    unit: value === null ? undefined : "g",
  });

  const details = [
    ["Saksı numarası", String(pot.number)],
    ["Ad", pot.name ?? NO_DATA],
    ["Elektrot kanalı", String(pot.id)],
    ["Deney grubu", pot.moistureGroup ? MOISTURE_GROUP_LABELS[pot.moistureGroup] : NO_DATA],
    [
      "Hedef nem aralığı",
      pot.targetMoistureMinPct !== null && pot.targetMoistureMaxPct !== null
        ? `%${formatAmount(pot.targetMoistureMinPct)} – %${formatAmount(pot.targetMoistureMaxPct)}`
        : NO_DATA,
    ],
    ["Toprak türü", pot.soilType ?? NO_DATA],
    ["Elektrot aralığı", withUnit(pot.electrodeSpacingMm, "mm")],
    ["Gömme derinliği", withUnit(pot.electrodeBurialDepthMm, "mm")],
  ] as const;

  return (
    <Card>
      <SectionHeader title="Saksı profili">
        {csrfToken ? <EditPotButton pot={pot} csrfToken={csrfToken} /> : null}
      </SectionHeader>
      <div className="space-y-5 px-4 py-4 sm:px-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Güncel ağırlık" {...weight(latest?.grams ?? null)} hint={weighed} />
          <Stat label="Hedef ağırlık" {...weight(pot.targetWeightG)} />
          <Stat label="Başlangıç ağırlığı" {...weight(pot.startWeightG)} />
          <Stat
            label="Tahmini su eksiği"
            value={deficit === null ? NO_DATA : formatAmount(deficit)}
            unit={deficit === null ? undefined : "mL"}
            hint={`1 g ≈ 1 mL · ${weighed}`}
          />
        </div>

        <div className="grid gap-5 sm:grid-cols-[14rem_minmax(0,1fr)]">
          {pot.asset ? (
            <div className="relative aspect-[4/3] overflow-hidden rounded-lg border border-line bg-subtle">
              {/* Already resized on upload, and the optimizer cannot see the view cookie. */}
              <Image
                src={assetUrl(pot.asset)}
                alt={`${title} fotoğrafı`}
                fill
                unoptimized
                className="object-cover"
              />
            </div>
          ) : (
            <div className="flex aspect-[4/3] items-center justify-center rounded-lg border border-dashed border-line bg-subtle text-sm text-muted">
              Fotoğraf: {NO_DATA}
            </div>
          )}
          <dl className="grid content-start gap-x-6 text-sm lg:grid-cols-2">
            {details.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 border-b border-line py-2">
                <dt className="shrink-0 text-muted">{label}</dt>
                <dd className="min-w-0 text-right font-medium text-ink [overflow-wrap:anywhere]">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </Card>
  );
}

export function WeightsSection({
  potId,
  weights,
  minutes,
  wateringPage,
  csrfToken,
}: {
  potId: number;
  weights: WeightPage;
  /** Chart range and watering page, kept while paging. */
  minutes: number;
  wateringPage: number;
  csrfToken: string | null;
}) {
  const { entries, latest, page, pageCount, total } = weights;
  const pageHref = (target: number) => potPageHref(potId, minutes, target, wateringPage);

  return (
    <Card>
      <SectionHeader title="Tartımlar" id={WEIGHTS_HEADING_ID}>
        {csrfToken ? <AddWeightButton potId={potId} csrfToken={csrfToken} /> : null}
      </SectionHeader>

      {entries.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted sm:px-5">Henüz tartım kaydı yok.</p>
      ) : (
        <ul className="divide-y divide-line">
          {entries.map((entry) => {
            const grams = `${formatAmount(entry.grams)} g`;
            const time = formatWeighTime(entry.measuredAt);
            return (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
              >
                <div className="min-w-0 max-w-full text-sm [overflow-wrap:anywhere]">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="tabular font-semibold text-ink">{grams}</span>
                    {entry.id === latest?.id ? <Pill>Güncel</Pill> : null}
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    <time dateTime={entry.measuredAt}>{time}</time> · {entry.measuredBy}
                  </p>
                  {entry.note ? (
                    <p className="mt-1 whitespace-pre-line text-ink">{entry.note}</p>
                  ) : null}
                </div>
                {csrfToken ? (
                  <WeightActions
                    entry={entry}
                    summary={`${grams}, ${time}`}
                    csrfToken={csrfToken}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {pageCount > 1 ? (
        <nav
          aria-label="Tartım sayfaları"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm sm:px-5"
        >
          <p className="text-muted">
            Sayfa {page} / {pageCount} · {total} kayıt
          </p>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link href={pageHref(page - 1)} scroll={false} className={pageLinkClass}>
                Daha yeni
              </Link>
            ) : null}
            {page < pageCount ? (
              <Link href={pageHref(page + 1)} scroll={false} className={pageLinkClass}>
                Daha eski
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </Card>
  );
}

export function WateringsSkeleton() {
  return (
    <Card>
      <SectionHeader title="Sulamalar" />
      <p role="status" className="px-4 py-4 text-sm text-muted sm:px-5">
        Sulama kayıtları yükleniyor…
      </p>
    </Card>
  );
}

export function WateringsSection({
  pot,
  waterings,
  total,
  minutes,
  weightPage,
  csrfToken,
}: {
  pot: PotOption;
  waterings: WateringPage;
  total: PotWateringTotal | undefined;
  /** Chart range and weigh-in page, kept while paging. */
  minutes: number;
  weightPage: number;
  csrfToken: string | null;
}) {
  const { entries, page, pageCount } = waterings;
  const count = total?.count ?? 0;

  return (
    <Card>
      <SectionHeader title="Sulamalar" id={WATERINGS_HEADING_ID}>
        {csrfToken ? (
          <AddWateringButton pots={[pot]} defaultPotId={pot.id} csrfToken={csrfToken} />
        ) : null}
      </SectionHeader>

      <div className="grid gap-3 border-b border-line px-4 py-4 sm:grid-cols-2 sm:px-5">
        <Stat
          label="Toplam verilen su"
          value={total && count > 0 ? formatAmount(total.totalMl) : NO_DATA}
          unit={count > 0 ? "mL" : undefined}
          hint={`${count} sulama kaydı`}
        />
        <Stat
          label="Son sulama"
          value={total?.lastMl ? formatAmount(total.lastMl) : NO_DATA}
          unit={total?.lastMl ? "mL" : undefined}
          hint={
            total?.lastWateredAt ? formatWeighTime(total.lastWateredAt) : "Sulama kaydı yok"
          }
        />
      </div>

      <WateringList
        entries={entries}
        pots={[pot]}
        csrfToken={csrfToken}
        headingId={WATERINGS_HEADING_ID}
      />

      {pageCount > 1 ? (
        <nav
          aria-label="Sulama sayfaları"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm sm:px-5"
        >
          <p className="text-muted">
            Sayfa {page} / {pageCount} · {waterings.total} kayıt
          </p>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link
                href={potPageHref(pot.id, minutes, weightPage, page - 1)}
                scroll={false}
                className={pageLinkClass}
              >
                Daha yeni
              </Link>
            ) : null}
            {page < pageCount ? (
              <Link
                href={potPageHref(pot.id, minutes, weightPage, page + 1)}
                scroll={false}
                className={pageLinkClass}
              >
                Daha eski
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}

      <p className="border-t border-line px-4 py-3 text-sm sm:px-5">
        <Link
          href={`/watering?saksi=${pot.id}`}
          className="font-medium text-ink underline underline-offset-2"
        >
          Su ihtiyacı ve pompa debisi
        </Link>
      </p>
    </Card>
  );
}

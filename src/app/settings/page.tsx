import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { formatCalendarDay } from "@/app/watering/forms";
import { getEditorSession } from "@/lib/editor/guard";
import { MOISTURE_GROUP_LABELS } from "@/lib/experiment/contracts";
import { getPotSummaries, safeErrorCode, type PotSummary } from "@/lib/experiment/pots";
import { deviceId } from "@/lib/readings";
import type { ExperimentSettingsDto } from "@/lib/settings/contracts";
import { experimentDay, experimentDayText } from "@/lib/settings/experiment-day";
import { getExperimentSettings } from "@/lib/settings/store";
import { resolveViewMode } from "@/lib/view-mode";
import { ingestAddress, minuteToTime } from "./forms";
import { RetryButton } from "./retry-button";
import { EditSettingsButton } from "./settings-editor";

export const metadata: Metadata = { title: "Ayarlar" };

const NOT_SET = "ayarlanmadı";
const POT_IDS = [1, 2, 3, 4, 5, 6];

type Row = [label: string, value: ReactNode];

/** Null is a failed read and is shown as an error, never as missing data. */
async function load<T>(section: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    console.error(`[settings] ${section} read failed`, { code: safeErrorCode(error) });
    return null;
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="border-b border-line px-4 py-3 text-sm font-semibold text-ink sm:px-5">
        {title}
      </h2>
      <div className="space-y-4 px-4 py-4 text-sm sm:px-5">{children}</div>
    </Card>
  );
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="space-y-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3">
          <dt className="text-muted">{label}</dt>
          <dd className="tabular min-w-0 font-medium text-ink [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function LoadError({ message }: { message: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="alert" className="text-danger">
        {message}
      </p>
      <RetryButton />
    </div>
  );
}

const day = (value: string | null) => (value ? formatCalendarDay(value) : NOT_SET);
const amount = (value: string | null, unit: string) =>
  value === null ? NOT_SET : `${value.replace(".", ",")} ${unit}`;

function moistureRange({ sharedMoistureMinPct: min, sharedMoistureMaxPct: max }: ExperimentSettingsDto) {
  if (min === null || max === null) return NOT_SET;
  return `%${min.replace(".", ",")} – %${max.replace(".", ",")}`;
}

function SettingsSections({ settings }: { settings: ExperimentSettingsDto }) {
  return (
    <>
      <Section title="Deney takvimi">
        <Rows
          rows={[
            ["Bugün", experimentDayText(experimentDay(settings, new Date()))],
            ["Başlangıç tarihi", day(settings.startDate)],
            ["Bitiş tarihi", day(settings.endDate)],
            ["Günlük son kayıt saati", minuteToTime(settings.dailyDueMinute)],
          ]}
        />
      </Section>
      <Section title="Bildirim sınırları">
        <Rows
          rows={[
            ["Ortak toprak nemi aralığı", moistureRange(settings)],
            ["Gerilim değişim eşiği", amount(settings.voltageDeltaMv, "mV")],
            ["Gerilim karşılaştırma penceresi", `${settings.voltageWindowMinutes} dk`],
            ["Sulama uyarısı eşiği", amount(settings.wateringDeficitMl, "mL")],
            ["En eski geçerli tartım", `${settings.maxWeighInAgeHours} saat`],
            ["Çevrimdışı sayılma süresi", `${settings.offlineAfterSeconds} sn`],
          ]}
        />
        <p className="text-xs text-muted">
          Nem aralığı tek ortak sensör içindir, saksılara ayrı ayrı uygulanmaz.
        </p>
      </Section>
      <Section title="Pompa debisi">
        <Rows
          rows={[["Elle girilen debi", amount(settings.pumpFlowOverrideMlPerSecond, "mL/sn")]]}
        />
        <p className="text-xs text-muted">
          Yalnızca <Link href="/watering" className="underline underline-offset-2">Sulama</Link>{" "}
          sayfasındaki tahmini süre için kullanılır, pompayı çalıştırmaz. Ayarlanmadıysa debi
          denemelerinin ortalaması kullanılır.
        </p>
      </Section>
    </>
  );
}

function PotLinks({ pots }: { pots: PotSummary[] | null }) {
  return (
    <Section title="Saksı ayarları">
      <p className="text-muted">
        Deney grubu, hedef ağırlık ve hedef nem her saksının kendi sayfasında düzenlenir.
      </p>
      {pots ? null : <LoadError message="Saksı bilgileri yüklenemedi." />}
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {POT_IDS.map((id) => {
          const pot = pots?.find((item) => item.id === id);
          return (
            <li key={id} className="min-w-0">
              <Link
                href={`/pots/${id}`}
                className="block h-full rounded-lg border border-line bg-surface px-3.5 py-2.5 transition-colors hover:border-line-hover"
              >
                <span className="font-medium text-ink [overflow-wrap:anywhere]">
                  {pot ? (pot.name ?? `${pot.number}. Saksı`) : `Kanal ${id}`}
                </span>
                {pot ? (
                  <span className="mt-0.5 block text-xs text-muted">
                    Grup: {pot.moistureGroup ? MOISTURE_GROUP_LABELS[pot.moistureGroup] : NOT_SET}
                    {" · "}Hedef ağırlık: {amount(pot.targetWeightG, "g")}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="font-mono text-xs text-ink [overflow-wrap:anywhere]">{children}</code>;
}

function DeviceSection({ settings }: { settings: ExperimentSettingsDto | null }) {
  const address = ingestAddress(
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_ORIGIN?.split(",")[0],
  );
  const rows: Row[] = [
    ["Veri gönderme adresi", address ? <Code key="address">{address}</Code> : NOT_SET],
    ["Sunucudaki cihaz kimliği", <Code key="id">{deviceId()}</Code>],
  ];
  if (settings) {
    rows.push(
      ["Planlanan cihaz kimliği", settings.plannedDeviceId ?? NOT_SET],
      ["Planlanan ölçüm aralığı", `${settings.plannedSampleSeconds} sn`],
    );
  }
  return (
    <Section title="ESP32 bağlantısı">
      <p className="rounded-lg border border-warn-line bg-warn-surface px-3.5 py-2.5 text-warn-strong">
        Burada kaydetmek cihazı değiştirmez. Planlanan değerler, aşağıdaki adımlarla elle
        yüklenince geçerli olur.
      </p>
      <Rows rows={rows} />
      <p className="text-ink">
        Deney sürerken cihaz kimliğini değiştirmeyin; eski kimlikle gönderilen ölçümler silinmez ama
        sitede artık görünmez.
      </p>
      {settings ? (
        <div>
          <h3 className="font-semibold text-ink">Ölçüm aralığını değiştirme</h3>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-muted">
            <li>
              <Code>firmware/saksi_takip/saksi_takip.ino</Code> dosyasını Arduino IDE ile açın.
            </li>
            <li>
              Aralık satırını şöyle yazın (değer milisaniyedir):{" "}
              <Code>#define SAMPLE_INTERVAL_MS {settings.plannedSampleSeconds * 1000}</Code>
            </li>
            <li>ESP32’yi USB ile bağlayıp yazılımı yükleyin.</li>
            <li>Seri Monitör’de başlangıçta yazan ölçüm aralığını kontrol edin.</li>
          </ol>
        </div>
      ) : null}
      <p className="text-xs text-muted">
        Cihaz kimliği değişecekse yazılımdaki ve sunucudaki <Code>DEVICE_ID</Code> birlikte
        değiştirilmeli. İkisi farklıysa ölçümler reddedilir.
      </p>
    </Section>
  );
}

export default async function SettingsPage() {
  await connection();
  const mode = await resolveViewMode();
  const title = "Ayarlar";
  const description = "Deney takvimi, sınırlar ve cihaz bilgileri";

  if (mode === "demo") {
    return (
      <div>
        <PageHeader title={title} description={description} />
        <EmptyState
          title="Demo görünümündesiniz"
          description="Ayarlar yalnızca canlı görünümde gösterilir. Demo için örnek ayar üretilmez."
        />
      </div>
    );
  }

  const [settings, pots, editor] = await Promise.all([
    load("settings", async () => {
      const { prisma } = await import("@/lib/db");
      return getExperimentSettings(prisma);
    }),
    load("pots", getPotSummaries),
    getEditorSession(),
  ]);

  return (
    <div>
      <PageHeader title={title} description={description}>
        {settings && editor ? (
          <EditSettingsButton settings={settings} csrfToken={editor.csrfToken} />
        ) : null}
      </PageHeader>
      <div className="space-y-6">
        {settings ? (
          <SettingsSections settings={settings} />
        ) : (
          <Section title="Deney ayarları">
            <LoadError message="Ayarlar yüklenemedi." />
          </Section>
        )}
        <PotLinks pots={pots} />
        <DeviceSection settings={settings} />
        {editor ? null : (
          <p className="text-xs text-muted">Ayarları yalnızca giriş yapan editör değiştirebilir.</p>
        )}
      </div>
    </div>
  );
}

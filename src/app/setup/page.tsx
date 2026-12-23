import type { Metadata } from "next";
import { headers } from "next/headers";
import { Card, PageHeader, Pill } from "@/components/ui";
import { POTS } from "@/lib/pots";
import { deviceId } from "@/lib/readings";
import { resolveViewMode } from "@/lib/view-mode";

export const metadata: Metadata = {
  title: "Kurulum",
  description:
    "Cihaz bağlantısı, ortam değişkenleri, kalibrasyon ve telefon kurulumu",
};

const ENV_VARS: Array<{
  name: string;
  description: string;
  tag: "Zorunlu" | "Canlı modda" | "Opsiyonel";
}> = [
  {
    name: "INGEST_TOKEN",
    description:
      "Cihazdan gelen ölçüm isteklerini doğrulayan paylaşılan anahtar. Canlı modda zorunlu.",
    tag: "Zorunlu",
  },
  {
    name: "DEVICE_ID",
    description:
      "Kayıtların hangi cihaza ait olduğunu belirler; boşsa esp32-main kullanılır.",
    tag: "Opsiyonel",
  },
  {
    name: "DATABASE_URL",
    description:
      "Supabase PostgreSQL bağlantısı. Canlı kayıtlar bu veritabanına yazılır ve buradan okunur.",
    tag: "Canlı modda",
  },
  {
    name: "DIRECT_URL",
    description:
      "Prisma CLI ve migration için doğrudan veritabanı bağlantısı; uygulama çalışma zamanında kullanılmaz.",
    tag: "Opsiyonel",
  },
  {
    name: "DEMO_MODE",
    description:
      "Açılış görünümü: 1 demo, 0 canlı. Cihaz verisi, veritabanı tanımlıysa her iki görünümde de kaydedilir.",
    tag: "Opsiyonel",
  },
  {
    name: "UPSTASH_REDIS_REST_URL",
    description:
      "Upstash Redis REST adresi. Jetonla birlikte API hız sınırlaması için kullanılır.",
    tag: "Opsiyonel",
  },
  {
    name: "UPSTASH_REDIS_REST_TOKEN",
    description:
      "Upstash Redis erişim jetonu. URL ile birlikte tanımlanmalıdır.",
    tag: "Opsiyonel",
  },
  {
    name: "NEXT_PUBLIC_APP_URL",
    description:
      "Canlıda sitenin tam adresi; örnek uç nokta URL'si bu değerden üretilir (ör. https://saksi.vercel.app).",
    tag: "Opsiyonel",
  },
];

/**
 * Only trusts an absolute http(s) app URL or a loopback host header. Anything
 * else falls back to the placeholder, so a spoofed forwarding header cannot
 * rewrite the endpoint shown on the page.
 */
const PLACEHOLDER_URL = "https://<alan-adın>";

function resolveBaseUrl(appUrl: string | undefined, host: string | null) {
  if (appUrl) {
    try {
      const url = new URL(appUrl);
      if (url.protocol === "https:" || url.protocol === "http:") {
        return url.origin;
      }
    } catch {
      // Geçersiz değer: aşağıdaki güvenli seçeneklere dön.
    }
  }

  if (host && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host)) {
    return `http://${host}`;
  }

  return PLACEHOLDER_URL;
}

export default async function SetupPage() {
  const host = (await headers()).get("host");
  const baseUrl = resolveBaseUrl(process.env.NEXT_PUBLIC_APP_URL, host);
  const endpoint = `${baseUrl}/api/ingest`;

  const demo = (await resolveViewMode()) === "demo";
  const tokenConfigured = Boolean(process.env.INGEST_TOKEN);
  const databaseConfigured = Boolean(process.env.DATABASE_URL);
  const id = deviceId();

  return (
    <div>
      <PageHeader
        title="Kurulum"
        description="Cihaz bağlantısı, ortam değişkenleri, kalibrasyon ve telefon kurulumu"
      />

      <section aria-label="Sistem durumu" className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-line bg-surface px-4 py-3">
          <p className="text-xs font-medium text-muted">Çalışma modu</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Pill tone={demo ? "neutral" : "live"}>
              {demo ? "Demo" : "Canlı"}
            </Pill>
            <span className="text-xs text-muted">
              {demo ? "Sentetik veri" : "Gerçek ölçüm"}
            </span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            Üst çubuktaki Demo / Canlı düğmesi yalnızca görünümü değiştirir.
            Cihaz verisi her iki görünümde de kaydedilir.
          </p>
        </div>

        <div className="rounded-xl border border-line bg-surface px-4 py-3">
          <p className="text-xs font-medium text-muted">Ingest jetonu</p>
          <div className="mt-1.5">
            <Pill tone={tokenConfigured ? "ok" : "warn"}>
              {tokenConfigured ? "Tanımlı" : "Tanımlı değil"}
            </Pill>
          </div>
          <p className="mt-1 font-mono text-[11px] text-muted">INGEST_TOKEN</p>
        </div>

        <div className="rounded-xl border border-line bg-surface px-4 py-3">
          <p className="text-xs font-medium text-muted">Cihaz kimliği</p>
          <p className="mt-1.5 break-words font-mono text-sm font-medium text-ink">
            {id}
          </p>
          <p className="mt-1 font-mono text-[11px] text-muted">DEVICE_ID</p>
        </div>

        <div className="rounded-xl border border-line bg-surface px-4 py-3">
          <p className="text-xs font-medium text-muted">Veritabanı</p>
          <div className="mt-1.5">
            <Pill tone={databaseConfigured ? "ok" : "warn"}>
              {databaseConfigured ? "Tanımlı" : "Tanımlı değil"}
            </Pill>
          </div>
          <p className="mt-1 font-mono text-[11px] text-muted">DATABASE_URL</p>
        </div>
      </section>

      <div className="space-y-4">
        <Card>
          <div className="border-b border-line px-4 py-3 sm:px-5">
            <h2 className="text-sm font-semibold text-ink">1. Cihaz</h2>
            <p className="mt-1 text-xs text-muted">
              ESP32 her ölçüm döngüsünde aşağıdaki isteği gönderir. Adres ve
              jeton değerleri gerçek ortamla değiştirilmelidir.
            </p>
          </div>
          <div className="px-4 py-4 sm:px-5">
            <pre className="overflow-x-auto rounded-xl border border-line bg-subtle p-4 font-mono text-xs leading-relaxed text-ink">
{`POST ${endpoint}
x-device-token: <INGEST_TOKEN>
content-type: application/json

{
  "sampleId": "esp32-20261214-1030",
  "electrodeMv": [642.5, 531.2, 708.0, 462.4, 601.8, 579.3],
  "soilTempC": 21.4,
  "soilMoisture": 42.8,
  "airTempC": 23.6,
  "airHumidity": 51.2
}`}
            </pre>
            {baseUrl === PLACEHOLDER_URL ? (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                Canlıda gerçek adresi görmek için NEXT_PUBLIC_APP_URL
                tanımlayın.
              </p>
            ) : null}
            <p className="mt-2 text-xs leading-relaxed text-muted">
              sampleId her yeni ölçümde farklı olmalı; aynı paket yeniden
              gönderilirse aynı kimlik kullanılmalı. Değerler örnektir, gerçek
              ölçümlerle değişir.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              İsteğe bağlı status nesnesi cihazın durumunu bildirir. Gönderilirse
              beş alanı da içermelidir: wifiRssi, sdOk, tankOk, uptimeSeconds ve
              pendingSamples. İlk üçü bilinmiyorsa null olabilir.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Önce veritabanını ve siteyi güncelleyin, yeni firmware’i en son
              yükleyin. Eski sunucu status içeren ölçümleri reddeder.
            </p>
          </div>
        </Card>

        <Card>
          <div className="border-b border-line px-4 py-3 sm:px-5">
            <h2 className="text-sm font-semibold text-ink">
              2. Ortam değişkenleri
            </h2>
            <p className="mt-1 text-xs text-muted">
              Değerler bu sayfada gösterilmez; yalnızca hangi değişkenin ne işe
              yaradığı listelenir.
            </p>
          </div>
          <ul className="divide-y divide-line">
            {ENV_VARS.map((item) => (
              <li
                key={item.name}
                className="grid gap-1 px-4 py-3 sm:grid-cols-[220px_1fr_auto] sm:items-baseline sm:gap-4 sm:px-5"
              >
                <code className="font-mono text-xs font-semibold text-ink">
                  {item.name}
                </code>
                <span className="text-sm leading-relaxed text-muted">
                  {item.description}
                </span>
                <span className="justify-self-start sm:justify-self-end">
                  <Pill tone="neutral">{item.tag}</Pill>
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <div className="border-b border-line px-4 py-3 sm:px-5">
            <h2 className="text-sm font-semibold text-ink">3. Kalibrasyon</h2>
            <p className="mt-1 text-xs text-muted">
              Bantlar yer tutucudur; her saksı için ayrı ölçümle kalibre
              edilmelidir.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line bg-subtle text-left text-[11px] uppercase tracking-wide text-muted">
                  <th scope="col" className="px-4 py-2 font-medium sm:px-5">
                    Saksı
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Referans bant
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium sm:px-5">
                    Durum
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {POTS.map((pot) => (
                  <tr key={pot.index}>
                    <th
                      scope="row"
                      className="whitespace-nowrap px-4 py-2.5 text-left font-medium text-ink sm:px-5"
                    >
                      {pot.name}
                    </th>
                    <td className="tabular whitespace-nowrap px-4 py-2.5 text-ink">
                      {pot.band[0]}–{pot.band[1]} mV
                    </td>
                    <td className="px-4 py-2.5 sm:px-5">
                      <Pill tone="neutral">Yer tutucu</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-line px-4 py-3 sm:px-5">
            <p className="text-xs leading-relaxed text-muted">
              Tek okuma yerine birkaç dakikalık ortalamayı karşılaştırın.
              Elektrot mV değeri toprak nemi ve sıcaklıkla birlikte kayar; bu
              yüzden kalibrasyonu kuru ve nemli toprakta ayrı ayrı yapın.
            </p>
          </div>
        </Card>

        <Card>
          <div className="border-b border-line px-4 py-3 sm:px-5">
            <h2 className="text-sm font-semibold text-ink">
              4. Telefona kurulum
            </h2>
            <p className="mt-1 text-xs text-muted">
              Uygulama aynı adres üzerinden PWA olarak çalışır; mağaza kurulumu
              gerekmez.
            </p>
          </div>
          <div className="grid gap-3 px-4 py-4 sm:grid-cols-2 sm:px-5">
            <div className="rounded-xl border border-line px-4 py-3">
              <h3 className="text-sm font-semibold text-ink">
                Android · Chrome
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Tarayıcı menüsünden <span className="font-medium text-ink">Ana
                ekrana ekle</span> seçeneğini kullanın.
              </p>
            </div>
            <div className="rounded-xl border border-line px-4 py-3">
              <h3 className="text-sm font-semibold text-ink">
                iPhone · Safari
              </h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Paylaş menüsünü açıp{" "}
                <span className="font-medium text-ink">
                  Paylaş → Ana Ekrana Ekle
                </span>{" "}
                adımını izleyin.
              </p>
            </div>
          </div>
        </Card>

        <Card>
          <div className="border-b border-line px-4 py-3 sm:px-5">
            <h2 className="text-sm font-semibold text-ink">Donanım notları</h2>
          </div>
          <ul className="list-disc space-y-2 px-4 py-4 pl-8 text-sm leading-relaxed text-muted sm:px-5 sm:pl-9">
            <li>
              ESP32’nin dahili ADC’si gürültülüdür ve 3,3 V raylına
              yakın doğrusal çalışmaz. ~1 mV’luk elektrot sinyalleri için
              ADS1115 (16 bit, I2C) veya op-amp kademesi kullanın.
            </li>
            <li>
              ADC girişine asla 3,3 V üzerinde gerilim vermeyin. Daha yüksek
              gerilimler için gerilim bölücü kullanın.
            </li>
            <li>DS18B20 veri hattına 4,7 kΩ pull-up direnç bağlayın.</li>
            <li>
              DHT22 3,3 V ile çalışır; okuma kararlılığı için kabloyu kısa
              tutun.
            </li>
          </ul>
        </Card>
      </div>
    </div>
  );
}

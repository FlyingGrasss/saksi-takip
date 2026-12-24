import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { Card, PageHeader, Pill } from "@/components/ui";
import { deviceId } from "@/lib/readings";
import { resolveViewMode } from "@/lib/view-mode";

export const metadata: Metadata = {
  title: "Kurulum",
  description: "Ölçüm kartını ve telefonu adım adım hazırlama",
};

// The device facts below come from firmware/README.md and saksi_takip.ino.

const PARTS = [
  "ESP32 geliştirme kartı, 5 V USB adaptör (en az 1 A) ve kablosu",
  "2 adet ADS1115 modülü",
  "6 çift bakır ve çinko elektrot",
  "DS18B20 toprak sıcaklığı sensörü ve 4,7 kΩ direnç",
  "DHT22 hava sensörü ve 10 kΩ direnç (modülün üzerinde varsa gerekmez)",
  "Kapasitif toprak nemi sensörü",
  "Devre tahtası ve jumper kablolar",
  "2,4 GHz WiFi ağı. ESP32, 5 GHz ağlara bağlanamaz.",
];

const LIBRARIES = [
  "OneWire (Paul Stoffregen)",
  "DallasTemperature (Miles Burton)",
  "DHT sensor library (Adafruit); sorarsa Adafruit Unified Sensor’ı da kurun",
  "Adafruit ADS1X15 (Adafruit)",
];

const WIRING: Array<{ part: string; wires: Array<[from: string, to: string]> }> = [
  {
    part: "DS18B20 (toprak sıcaklığı)",
    wires: [
      ["Kırmızı", "3,3 V"],
      ["Siyah", "GND"],
      ["Sarı", "GPIO 4"],
      ["4,7 kΩ direnç", "GPIO 4 ile 3,3 V arası"],
    ],
  },
  {
    part: "DHT22 (hava)",
    wires: [
      ["VDD (+)", "3,3 V"],
      ["GND (−)", "GND"],
      ["DATA", "GPIO 27"],
      ["10 kΩ direnç", "GPIO 27 ile 3,3 V arası"],
    ],
  },
  {
    part: "Kapasitif nem sensörü",
    wires: [
      ["VCC", "3,3 V"],
      ["GND", "GND"],
      ["AOUT", "GPIO 34"],
    ],
  },
  {
    part: "ADS1115, birinci modül",
    wires: [
      ["VDD", "3,3 V"],
      ["GND ve ADDR", "GND"],
      ["SDA", "GPIO 21"],
      ["SCL", "GPIO 22"],
      ["A0, A1, A2, A3", "1, 2, 3 ve 4. saksının bakırı"],
    ],
  },
  {
    part: "ADS1115, ikinci modül",
    wires: [
      ["VDD ve ADDR", "3,3 V"],
      ["GND", "GND"],
      ["SDA", "GPIO 21"],
      ["SCL", "GPIO 22"],
      ["A0, A1", "5 ve 6. saksının bakırı"],
    ],
  },
  {
    part: "Elektrotlar",
    wires: [
      ["Bakır (+)", "ADS1115 girişi"],
      ["Çinko (−)", "GND"],
    ],
  },
];

const PROBLEMS: Array<{ sign: string; fix: string }> = [
  {
    sign: "Yükleme “Connecting...” yazısında kalıyor",
    fix: "BOOT tuşunu basılı tutun, EN tuşuna bir kez basın, sonra BOOT’u bırakın.",
  },
  {
    sign: "[WiFi] bağlanamadı",
    fix: "secrets.h içindeki WiFi adını ve şifresini kontrol edin. Ağ 2,4 GHz olmalı.",
  },
  {
    sign: "HTTP 401",
    fix: "Cihaz anahtarı yanlış. Emre’nin verdiği değeri secrets.h dosyasına yeniden, eksiksiz yapıştırın.",
  },
  {
    sign: "HTTP 409",
    fix: "Kartın DEVICE_ID değeri sitedekiyle aynı değil. saksi_takip.ino içindeki değeri değiştirdiyseniz geri alın.",
  },
  {
    sign: "HTTP 400, 429 veya 503",
    fix: "Sunucu ölçümü kabul etmedi. Satırı kopyalayıp Emre’ye iletin.",
  },
  {
    sign: "Eksi bir HTTP kodu",
    fix: "WiFi veya internet yok. Kart bir sonraki ölçümde yeniden dener.",
  },
  {
    sign: "toprak=nan veya -127",
    fix: "DS18B20 kablolarını, 4,7 kΩ direnci ve 3,3 V beslemeyi kontrol edin.",
  },
  {
    sign: "Elektrot değeri 0.0",
    fix: "Bakır ve çinko ters ya da boşta olabilir. ADS1115 kablolarına ve ADDR bağlantılarına da bakın.",
  },
];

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

const listClass = "list-disc space-y-1.5 pl-5";
const linkClass = "font-medium text-ink underline underline-offset-2";

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li>
      <Card>
        <h2 className="border-b border-line px-4 py-3 text-sm font-semibold text-ink sm:px-5">
          {number}. {title}
        </h2>
        <div className="space-y-3 px-4 py-4 text-sm leading-relaxed text-muted [overflow-wrap:anywhere] sm:px-5">
          {children}
        </div>
      </Card>
    </li>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <code className="font-mono text-[13px] text-ink">{children}</code>;
}

function Strong({ children }: { children: ReactNode }) {
  return <span className="font-medium text-ink">{children}</span>;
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
      <PageHeader title="Kurulum" description="Ölçüm kartını ve telefonu adım adım hazırlayın" />

      <p className="mb-4 rounded-xl border border-warn-line bg-warn-surface px-4 py-3 text-sm leading-relaxed text-warn-strong">
        <span className="font-medium">Yeni kod henüz gerçek bir kartta denenmedi.</span> Yalnızca
        derlendi. İlk yüklemede sorun çıkabilir; gördüğünüz hatayı not edip Emre’ye iletin.
      </p>

      <ol className="space-y-4">
        <Step number={1} title="Malzemeleri hazırlayın">
          <ul className={listClass}>
            {PARTS.map((part) => (
              <li key={part}>{part}</li>
            ))}
          </ul>
          <p>SD kart modülü ve su seviye anahtarı isteğe bağlıdır. İlk kurulumda takmayın.</p>
        </Step>

        <Step number={2} title="Arduino IDE’yi hazırlayın">
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>Bilgisayara Arduino IDE 2.x kurun.</li>
            <li>
              <Strong>File → Preferences → Additional boards manager URLs</Strong> alanına şu adresi
              ekleyin:{" "}
              <Code>https://espressif.github.io/arduino-esp32/package_esp32_index.json</Code>
            </li>
            <li>
              <Strong>Tools → Board → Boards Manager</Strong> içinden{" "}
              <Strong>esp32 by Espressif Systems</Strong> paketini kurun. Kod 2.0.17 ve 3.3.13
              sürümleriyle derlendi; 4.x denenmedi.
            </li>
            <li>
              <Strong>Library Manager</Strong> içinden şu kütüphaneleri kurun:
              <ul className={`${listClass} mt-1.5`}>
                {LIBRARIES.map((library) => (
                  <li key={library}>{library}</li>
                ))}
              </ul>
            </li>
          </ol>
        </Step>

        <Step number={3} title="Gizli bilgileri yazın">
          <p>
            Projedeki <Code>firmware/saksi_takip</Code> klasörünü açın.{" "}
            <Code>secrets.example.h</Code> dosyasını aynı klasöre kopyalayın ve kopyanın adını{" "}
            <Code>secrets.h</Code> yapın. İçinde dört değeri doldurun:
          </p>
          <ul className={listClass}>
            <li>
              <Code>WIFI_SSID</Code>: WiFi ağının adı
            </li>
            <li>
              <Code>WIFI_PASSWORD</Code>: WiFi şifresi
            </li>
            <li>
              <Code>API_URL</Code>: bu sitenin <Code>https://</Code> ile başlayan adresi ve sonuna{" "}
              <Code>/api/ingest</Code>
            </li>
            <li>
              <Code>INGEST_TOKEN</Code>: cihaz anahtarı.{" "}
              <Strong>Emre bunu size özel olarak verir.</Strong>
            </li>
          </ul>
          <p>
            Değerleri tırnak işaretlerinin içine yazın. <Code>secrets.h</Code> dosyasını kimseyle
            paylaşmayın, ödeve veya gruba eklemeyin.
          </p>
        </Step>

        <Step number={4} title="Kabloları bağlayın">
          <p>
            Sensörleri 3,3 V ile besleyin; sinyal uçlarına 5 V vermeyin. Bütün GND uçları ortak
            olmalı.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {WIRING.map(({ part, wires }) => (
              <div key={part} className="min-w-0 rounded-xl border border-line px-4 py-3">
                <h3 className="text-sm font-semibold text-ink">{part}</h3>
                <dl className="mt-2 divide-y divide-line">
                  {wires.map(([from, to]) => (
                    <div key={from} className="grid grid-cols-2 gap-3 py-1.5">
                      <dt>{from}</dt>
                      <dd className="font-medium text-ink">{to}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
          <p>
            Bir saksıdaki bakır ve çinko birbirine değmesin. Bütün saksılarda aynı derinliği ve
            yaklaşık aynı aralığı kullanın.
          </p>
        </Step>

        <Step number={5} title="Kodu SD kart kapalıyken yükleyin">
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>
              <Code>saksi_takip.ino</Code> dosyasını Arduino IDE ile açın. Dosyayı klasöründen
              çıkarmayın.
            </li>
            <li>
              Kodda <Code>#define USE_SD_CARD 0</Code> yazdığını görün. İlk yüklemede böyle kalsın.
            </li>
            <li>
              Kartı USB ile bilgisayara bağlayın. <Strong>Tools</Strong> menüsünde Board için{" "}
              <Strong>ESP32 Dev Module</Strong>, Port için kartın portunu seçin.
            </li>
            <li>
              <Strong>Upload</Strong> düğmesine basın.
            </li>
            <li>
              <Strong>Tools → Serial Monitor</Strong> penceresini açın ve hızı{" "}
              <Strong>115200</Strong> yapın.
            </li>
          </ol>
          <p>
            Her şey yolundaysa 5 saniyede bir <Code>HTTP 200</Code> ve <Code>[POST] tamam.</Code>{" "}
            satırlarını görürsünüz.
          </p>
          <p>
            SD kartı ancak veri düzenli geldikten sonra ekleyin: FAT32 kartı ve modülü takın,{" "}
            <Code>USE_SD_CARD</Code> değerini <Code>1</Code> yapıp kodu yeniden yükleyin. Modülün
            uçları: SCK GPIO 18, MISO GPIO 19, MOSI GPIO 23, CS GPIO 25.
          </p>
        </Step>

        <Step number={6} title="Verinin geldiğini Panel’de görün">
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>
              <Link href="/" className={linkClass}>
                Panel
              </Link>{" "}
              sayfasını açın ve üstteki düğmeden <Strong>Canlı</Strong> görünümü seçin. Demo
              görünümündeki sayılar örnektir.
            </li>
            <li>
              <Strong>Cihaz (ESP32)</Strong> kartında <Strong>Çevrimiçi</Strong> yazmalı.
            </li>
            <li>
              Aynı karttaki <Strong>Son ölçüm zamanı</Strong> ilerlemeli.
            </li>
          </ol>
          <p>
            Sonra toprak nemi sensörünü{" "}
            <Link href="/calibration" className={linkClass}>
              Kalibrasyon
            </Link>{" "}
            sayfasıyla ayarlayın. Deney tarihleri ve sınırlar{" "}
            <Link href="/settings" className={linkClass}>
              Ayarlar
            </Link>{" "}
            sayfasındadır.
          </p>
        </Step>

        <Step number={7} title="Veri gelmiyorsa bunlara bakın">
          <p>
            Önce Serial Monitor penceresindeki son satırları okuyun. Kartın üzerindeki LED, WiFi
            bağlıyken sabit yanar; veri gönderilemezse yanıp söner. Bazı kartlarda ters çalışır.
          </p>
          <dl className="divide-y divide-line border-y border-line">
            {PROBLEMS.map(({ sign, fix }) => (
              <div key={sign} className="grid gap-1 py-2.5 sm:grid-cols-[minmax(0,14rem)_1fr] sm:gap-4">
                <dt className="font-medium text-ink">{sign}</dt>
                <dd>{fix}</dd>
              </div>
            ))}
          </dl>
        </Step>

        <Step number={8} title="Siteyi telefona ekleyin">
          <p>Mağazadan bir şey indirmeniz gerekmez.</p>
          <ul className={listClass}>
            <li>
              <Strong>Android, Chrome:</Strong> sağ üstteki menüden <Strong>Ana ekrana ekle</Strong>{" "}
              seçeneğine dokunun.
            </li>
            <li>
              <Strong>iPhone, Safari:</Strong> <Strong>Paylaş</Strong> düğmesine dokunun, sonra{" "}
              <Strong>Ana Ekrana Ekle</Strong> seçin.
            </li>
          </ul>
        </Step>
      </ol>

      <details className="mt-6 rounded-xl border border-line bg-surface">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-ink sm:px-5">
          Geliştirici bilgileri
        </summary>
        <div className="space-y-6 border-t border-line px-4 py-4 sm:px-5">
          <section aria-label="Sistem durumu" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-line px-4 py-3">
              <p className="text-xs font-medium text-muted">Çalışma modu</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Pill tone={demo ? "neutral" : "live"}>{demo ? "Demo" : "Canlı"}</Pill>
                <span className="text-xs text-muted">
                  {demo ? "Sentetik veri" : "Gerçek ölçüm"}
                </span>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Üst çubuktaki Demo / Canlı düğmesi yalnızca görünümü değiştirir. Cihaz verisi her
                iki görünümde de kaydedilir.
              </p>
            </div>

            <div className="rounded-xl border border-line px-4 py-3">
              <p className="text-xs font-medium text-muted">Cihaz anahtarı</p>
              <div className="mt-1.5">
                <Pill tone={tokenConfigured ? "ok" : "warn"}>
                  {tokenConfigured ? "Tanımlı" : "Tanımlı değil"}
                </Pill>
              </div>
              <p className="mt-1 font-mono text-[11px] text-muted">INGEST_TOKEN</p>
            </div>

            <div className="rounded-xl border border-line px-4 py-3">
              <p className="text-xs font-medium text-muted">Cihaz kimliği</p>
              <p className="mt-1.5 break-words font-mono text-sm font-medium text-ink">{id}</p>
              <p className="mt-1 font-mono text-[11px] text-muted">DEVICE_ID</p>
            </div>

            <div className="rounded-xl border border-line px-4 py-3">
              <p className="text-xs font-medium text-muted">Veritabanı</p>
              <div className="mt-1.5">
                <Pill tone={databaseConfigured ? "ok" : "warn"}>
                  {databaseConfigured ? "Tanımlı" : "Tanımlı değil"}
                </Pill>
              </div>
              <p className="mt-1 font-mono text-[11px] text-muted">DATABASE_URL</p>
            </div>
          </section>

          <section aria-labelledby="request-title">
            <h2 id="request-title" className="text-sm font-semibold text-ink">
              İstek örneği
            </h2>
            <pre
              tabIndex={0}
              aria-labelledby="request-title"
              className="mt-2 overflow-x-auto rounded-xl border border-line bg-subtle p-4 font-mono text-xs leading-relaxed text-ink"
            >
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
            <div className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
              {baseUrl === PLACEHOLDER_URL ? (
                <p>Canlıda gerçek adresi görmek için NEXT_PUBLIC_APP_URL tanımlayın.</p>
              ) : null}
              <p>
                sampleId her yeni ölçümde farklı olmalı; aynı paket yeniden gönderilirse aynı kimlik
                kullanılmalı. Değerler örnektir, gerçek ölçümlerle değişir.
              </p>
              <p>
                İsteğe bağlı status nesnesi cihazın durumunu bildirir. Gönderilirse beş alanı da
                içermelidir: wifiRssi, sdOk, tankOk, uptimeSeconds ve pendingSamples. İlk üçü
                bilinmiyorsa null olabilir.
              </p>
              <p>
                Önce veritabanını ve siteyi güncelleyin, yeni firmware’i en son yükleyin. Eski sunucu
                status içeren ölçümleri reddeder.
              </p>
            </div>
          </section>

          <section aria-labelledby="env-title">
            <h2 id="env-title" className="text-sm font-semibold text-ink">
              Ortam değişkenleri
            </h2>
            <p className="mt-1 text-xs text-muted">Değerler bu sayfada gösterilmez.</p>
            <ul className="mt-2 divide-y divide-line border-y border-line">
              {ENV_VARS.map((item) => (
                <li
                  key={item.name}
                  className="grid gap-1.5 py-3 sm:grid-cols-[14rem_1fr_auto] sm:items-center sm:gap-4"
                >
                  <code className="font-mono text-xs font-semibold text-ink [overflow-wrap:anywhere]">
                    {item.name}
                  </code>
                  <span className="text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">
                    {item.description}
                  </span>
                  <span className="justify-self-start sm:justify-self-end">
                    <Pill tone="neutral">{item.tag}</Pill>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </details>
    </div>
  );
}

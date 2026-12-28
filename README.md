# Saksı Takip

**Canlı:** <https://saksi.balogrenci.org> (yedek:
<https://saksi-takip.vercel.app>; bazı ağlar `vercel.app` adreslerini engeller) · **Depo:**
<https://github.com/FlyingGrasss/saksi-takip>

Üst çubuktaki **Demo / Canlı** düğmesi sentetik seri ile veritabanındaki gerçek
kayıtlar arasında geçiş yapar; düğme yalnızca veritabanı tanımlıysa görünür.
Sayfaları görüntülemek için giriş gerekmez, kayıt eklemek ve düzenlemek için
ortak düzenleme parolası gerekir.

ESP32 tabanlı bir okul projesi: altı saksıdaki bakır/çinko elektrot
çiftlerinin ürettiği milivolt gerilimlerini, toprak sıcaklığını, toprak nemini
ve hava sıcaklığı/nemini ölçer; sonuçları canlı bir panelde, geçmiş
grafiklerinde ve CSV dışa aktarımında gösterir.

Cihaz 5 saniyede bir ölçüm gönderir. Panelde son ölçüm, her saksının bant
durumu, uyarılar ve seçilen zaman aralığının grafiği yer alır.

## Özellikler

- **Canlı panel:** son ölçüm, bağlantı durumu, toprak/hava sıcaklığı, toprak
  nemi ve hava nemi.
- **Altı saksı:** her saksı için ayrı elektrot gerilimi, renk kodu ve
  son ölçüm zamanı. Toprak nemi ve toprak sıcaklığı tek bir **ortak sensörden** gelir, saksı başına ölçülmez.
- **Saksı profilleri:** numara, ad, deney grubu (düşük/orta/yüksek nem),
  başlangıç ve hedef ağırlık, hedef nem aralığı, toprak türü, elektrot aralığı,
  gömme derinliği ve fotoğraf.
- **Elle tartım ve su tahmini:** her tartım gram, zaman, ölçen kişi ve notla
  kaydedilir. Ayrıntılar: [Ağırlık ve su eksiği](#ağırlık-ve-su-eksiği).
- **Sulama:** `/watering` sayfasında saksıların tahmini su ihtiyacı, elle
  girilen sulama kayıtları, saksı başına ve günlük toplamlar ve pompa debisi
  denemeleri. Debiden hesaplanan pompa süresi yalnızca bilgidir. Her saksının
  kendi sayfasında da sulama geçmişi, toplam mL ve son sulama görünür.
- **Bilimsel analiz:** `/analysis` sayfasında seçilen aralık için gerilimin
  zamana, ortak sensör değerlerine, deney grubuna ve tartımlara göre grafikleri,
  sulama öncesi ve sonrası karşılaştırması, günlük su kaybı ve özet
  istatistikler. Her grafik PNG veya CSV olarak
  indirilebilir.
- **Cihaz durumu:** panelde Wi-Fi sinyali, SD kart, su deposu ve gönderilmeyi
  bekleyen ölçüm sayısı. Cihazdan 120 saniyeden uzun süre istek gelmezse
  çevrimdışı sayılır. Takılı olmayan parça "Bilinmiyor" görünür.
- **Laboratuvar sonuçları:** `/lab-results` sayfasında bir saksıya veya ortak
  numuneye ait analizler; laboratuvar, tarih, parametre, birim, yöntem ve
  isteğe bağlı PDF raporu.
- **Geçmiş + CSV:** 1 saat, 6 saat, 24 saat ve 7 gün aralıklarında grafik;
  seçilen aralığı `;` ayraçlı, UTF-8 CSV olarak indirme.
- **Kurulum:** `/setup` sayfasında ESP32 ve telefon için adım adım anlatım
  (kablolama ayrıntıları `firmware/README.md`).
- **Ayarlar:** `/settings` sayfasında deney tarihleri, bildirim eşikleri, elle
  pompa debisi ve planlanan ölçüm aralığı. Buradaki hiçbir ayar cihaza
  gönderilmez.
- **Kalibrasyon:** `/calibration` sayfasında pompa debisi, toprak nem sensörü,
  100 g toprak su tutma, filtre kontrolü ve ADS1115/multimetre denemeleri;
  ortalama ve standart sapma kendiliğinden hesaplanır.
- **Elektrotlar:** `/electrodes` sayfasında malzeme, ölçü, temas alanı, kütle
  kaybı, oksitlenme notu, fotoğraf ve değiştirme geçmişi.
- **Günlük:** `/journal` sayfasında yapılacaklar, gözlem, sorun ve müdahaleler,
  fotoğraflar, günün tamamlanan ve eksik ölçümleri.
- **Bildirimler:** `/notifications` sayfası açıldığında o anki durum hesaplanır;
  e-posta veya telefon bildirimi gönderilmez. Eşiği girilmemiş kural
  "ayarlanmadı" görünür.
- **Raporlar:** `/reports` sayfasında günlük ve haftalık rapor, Excel, CSV,
  yazdırma görünümünden PDF ve en fazla 24 saatlik ham veri.
- **Düzeltme geçmişi:** `/reports/corrections` her düzenleme ve silmeyi eski ve
  yeni sayılarla listeler; serbest metinlerin yalnızca değiştiği yazılır.
- **Açık, koyu ve sistem teması.**
- **Demo / Canlı görünümü:** üst çubuktaki düğmeyle sentetik demo serisi ile
  veritabanındaki gerçek ölçümler arasında geçiş; cihaz verisi her iki
  görünümde de kaydedilir.
- **Telefona yükleme:** üst çubuktaki <em>Yükle</em> düğmesi PWA kurulumunu
  başlatır; tarayıcı desteklemiyorsa adım adım yönerge gösterir.
- **Demo modu:** veritabanı ve cihaz olmadan sentetik ama kararlı verilerle
  paneli deneme.

## Teknoloji

- Next.js 16 (App Router) + React 19
- Tailwind CSS 4
- Prisma 7 + Supabase PostgreSQL (`@prisma/adapter-pg` ile)
- Upstash Redis / Ratelimit (opsiyonel; yoksa bellek içi sınırlama)
- ESP32 firmware: Arduino C++ (`firmware/saksi_takip`)

## Yerel çalıştırma

Gereksinimler: Node.js 22.18+ (testler ve parola betiği TypeScript dosyalarını
doğrudan yükler) ve pnpm 12 (proje `packageManager` alanıyla sabitlenmiştir).

```bash
pnpm install
```

`pnpm install` sonrasında `prisma generate` otomatik çalışır. Ardından ortam
dosyasını oluşturun:

```powershell
Copy-Item .env.example .env
```

macOS / Linux:

```bash
cp .env.example .env
```

Demo için `.env` içinde şu değer yeterlidir:

```dotenv
DEMO_MODE="1"
```

```bash
pnpm dev
```

Tarayıcıda <http://localhost:3000> adresini açın. Demo modunda Supabase
bağlantısı, `INGEST_TOKEN` veya cihaz gerekmez; panel sentetik veri üretir.

Gerçek veriyle çalışmak için `DEMO_MODE="0"` yapın ve aşağıdaki Supabase
adımlarını uygulayın. `DEMO_MODE` boş bırakılırsa `DATABASE_URL` yokken demo,
varsa canlı mod açılır.

### Kontroller

```bash
pnpm typecheck
pnpm lint
pnpm test
```

`pnpm test` Node'un yerleşik test aracını kullanır (Node 22.18+), veritabanına
bağlanmaz.

## Ağırlık ve su eksiği

- **Güncel ağırlık** en yeni tartımdır; başlangıç ağırlığı bunun yerine
  kullanılmaz.
- **Tahmini su eksiği** = hedef ağırlık − güncel ağırlık, 1 g ≈ 1 mL kabulüyle.
  Hedefe ulaşıldıysa 0 mL, iki değerden biri eksikse "Veri yok" görünür.
- Tahmin bitkinin büyümesini ve son tartımdan sonraki buharlaşmayı hesaba
  katmaz.
- Değer yalnızca bilgi verir. **Uygulama pompayı çalıştırmaz; pompa yalnızca
  üzerindeki fiziksel düğmeyle çalışır.**
- Panel ağırlıkları sayfa açılırken okur. 5 saniyede bir yenilenen kısım
  yalnızca sensör verisidir; yeni tartımı görmek için sayfayı yenileyin.

## Düzenleme girişi

Kayıt eklemek, düzenlemek ve silmek için `/editor/login` sayfasında ortak
parolayla giriş yapılır; oturum 8 saat sürer. Kişisel hesap yoktur. Yazma
yalnızca **Canlı** görünümde açıktır.

1. Parolanın hash'ini üretin (en az 12 karakter). Betik parolayı gizli sorar;
   parolayı komut satırına yazmayın:

   ```bash
   node scripts/hash-editor-password.mjs
   ```

   Çıktı `EDITOR_PASSWORD_HASH` değeridir.
2. Paroladan bağımsız, en az 32 baytlık bir `EDITOR_SESSION_SECRET` üretin:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

3. `APP_ORIGIN` için sitenin tam kökenini sonda `/` olmadan yazın, ör.
   `https://saksi.vercel.app`. `https` zorunludur; `http` yalnızca yerel
   geliştirmede `localhost`, `127.0.0.1` veya `[::1]` için geçerlidir.

Üç değerden biri eksik veya geçersizse giriş ve kayıt kapalı kalır (`503`),
sayfalar okunmaya devam eder. Hash veya gizli anahtar değişirse açık
oturumların hepsi kapanır.

## Ortam değişkenleri

| Değişken | Zorunlu | Açıklama |
| --- | --- | --- |
| `DATABASE_URL` | Canlı modda | Supabase transaction pooler, port **6543** |
| `DIRECT_URL` | Migration için | Supabase doğrudan bağlantı, port **5432** |
| `INGEST_TOKEN` | Canlı modda | ESP32 isteklerini koruyan paylaşılan anahtar |
| `DEVICE_ID` | Hayır | Varsayılan `esp32-main`; panelin izlediği cihaz |
| `NEXT_PUBLIC_APP_URL` | Hayır | Kurulum sayfasındaki örnek uç nokta adresi; canlı site URL'si (ör. `https://saksi.vercel.app`) |
| `DEMO_MODE` | Hayır | `1` sentetik veri, `0` gerçek veritabanı |
| `EDITOR_PASSWORD_HASH` | Düzenleme için | Ortak parolanın hash'i; parolanın kendisi değil |
| `EDITOR_SESSION_SECRET` | Düzenleme için | Oturum çerezlerini imzalayan, en az 32 baytlık rastgele değer |
| `APP_ORIGIN` | Düzenleme için | Sitenin tam kökeni, ör. `https://saksi.vercel.app`; birden çok adres virgülle ayrılır |
| `UPSTASH_REDIS_REST_URL` | Hayır | Vercel'de kalıcı hız sınırı için |
| `UPSTASH_REDIS_REST_TOKEN` | Hayır | Upstash erişim anahtarı |

`INGEST_TOKEN` üretmek için:

```bash
openssl rand -hex 32
```

Aynı değeri Vercel ortam değişkenlerine ve
`firmware/saksi_takip/secrets.h` dosyasına yazın.

## Supabase kurulumu

1. Supabase'de yeni bir proje oluşturun ve veritabanı şifresini kaydedin.
2. **Project Settings → Database → Connection string** bölümünden iki
   bağlantıyı alın:
   - **Transaction pooler**, port `6543`. Kullanıcı adı
     `postgres.<proje-ref>` biçimindedir; bu değer `DATABASE_URL` olur. Ek
     query parametresi gerekmez.
   - **Direct connection**, port `5432`. Kullanıcı adı `postgres` olur; bu
     değer `DIRECT_URL` olur.
3. `.env` içine yazın:

   ```dotenv
   DATABASE_URL="postgresql://postgres.PROJE:sifre@aws-0-eu-central-1.pooler.supabase.com:6543/postgres"
   DIRECT_URL="postgresql://postgres:sifre@db.PROJE.supabase.co:5432/postgres"
   INGEST_TOKEN="openssl-ile-uretilen-anahtar"
   DEVICE_ID="esp32-main"
   DEMO_MODE="0"
   ```

4. Şemayı uygulayın. `prisma.config.ts` CLI için `DIRECT_URL` kullanır:

   ```bash
   pnpm exec prisma migrate deploy
   ```

   `prisma db push` (`pnpm db:push`) **kullanmayın**: migration'daki `CHECK`
   kısıtlarını, satır düzeyi güvenliği (RLS) ve altı saksının başlangıç
   kayıtlarını atlar; saksı sayfaları bu kayıtlar olmadan çalışmaz.

   Veritabanı ilk başta `db push` ile oluşturulduysa `readings` tablosu zaten
   vardır. `migrate deploy` öncesinde ilk migration'ı bir kez uygulanmış olarak
   işaretleyin:

   ```bash
   pnpm exec prisma migrate resolve --applied 20261214000000_init
   ```

5. `pnpm dev` ile canlı modu açın. Veri geldikçe panel dolar.

> Uygulama çalışma zamanında `DATABASE_URL` (pooler) kullanır; migration ve
> Prisma CLI doğrudan `DIRECT_URL` üzerinden çalışır. `DIRECT_URL` tanımlı
> değilse CLI pooler adresine düşmez, migration URL'siz kalır. Bağlantıda TLS
> kodda açılır (`ssl`, sertifika doğrulaması kapalı) ve havuz boyutu 3 ile
> sınırlıdır.

## Vercel'e dağıtım

1. Depoyu GitHub'a gönderin ve Vercel'de **New Project** ile içe aktarın.
   Framework otomatik olarak Next.js seçilir; build komutu varsayılan kalabilir
   (`pnpm install` sırasında `prisma generate` çalışır).
2. **Settings → Environment Variables** bölümüne Production ve Preview için
   şunları ekleyin:
   - `DATABASE_URL` (pooler, 6543)
   - `DIRECT_URL` (doğrudan, 5432)
   - `INGEST_TOKEN` (`openssl rand -hex 32` çıktısı)
   - `DEVICE_ID=esp32-main`
   - `DEMO_MODE=0`
   - `NEXT_PUBLIC_APP_URL=https://<proje>.vercel.app` (isteğe bağlı;
     `/setup` sayfasında gösterilen örnek uç noktayı düzeltir)
   - Düzenleme için: `EDITOR_PASSWORD_HASH`, `EDITOR_SESSION_SECRET`,
     `APP_ORIGIN`
   - İsteğe bağlı: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
3. Deploy sonrasında panel adresini açın. Cihaz için `API_URL` şu olmalıdır:
   `https://<proje>.vercel.app/api/ingest`
4. Aynı `INGEST_TOKEN` değerini firmware `secrets.h` dosyasına yazıp kartı
   yeniden yükleyin. Ayrıntılar: [`firmware/README.md`](firmware/README.md).

### Yeni sürüm yayınlama sırası

Vercel build'i migration çalıştırmaz. Şema değiştiyse sıra önemlidir:

1. `pnpm typecheck`, `pnpm lint` ve `pnpm test` geçmeli.
2. Yeni ortam değişkenleri varsa Vercel'e ekleyin.
3. Veritabanını yedekleyin ve yedeğin oluştuğunu kontrol edin.
4. Veritabanının saat diliminin `UTC` olduğunu kontrol edin (Supabase SQL
   Editor veya `psql`):

   ```sql
   SHOW timezone;
   ```

   Uygulamanın veritabanı bağdaştırıcısı (`@prisma/adapter-pg`) zamanları saat
   farkı bilgisi olmadan yazar ve okur. Saat dilimi UTC değilse PostgreSQL bu
   değerleri yerel saat sayar; kayıtlar saatlerce kayar. Sonuç `UTC` değilse
   devam etmeyin.
5. `DIRECT_URL` hedef veritabanını gösterirken migration'ı uygulayın:

   ```bash
   pnpm exec prisma migrate deploy
   ```

   Veritabanı `db push` ile oluşturulduysa önce
   [Supabase kurulumu](#supabase-kurulumu) 4. adımdaki `migrate resolve`
   komutunu çalıştırın.
6. Ancak bundan sonra kodu gönderin (push). Kod önce yayınlanırsa yeni
   tabloları kullanan bölümler tablolar oluşana kadar hata verir.
7. Yeni site yayına girdikten sonra, en son yeni firmware'i karta yükleyin. Eski
   sunucu `status` alanını tanımaz ve ölçümü `400` ile reddeder. Yeni sunucu
   eski firmware ile çalışmaya devam eder.

Bu sürümün migration'ı `20261224000000_watering_device`: `waterings`,
`pump_calibrations` ve `device_status` tablolarını ekler, var olan tabloları ve
satırları değiştirmez.

## API

Tüm yollar JSON döndürür; CSV dışa aktarımı hariç. Hatalar
`{ "code": "...", "message": "..." }` biçimindedir.

| Metot | Yol | Amaç | Kimlik doğrulama |
| --- | --- | --- | --- |
| `POST` | `/api/ingest` | ESP32 ölçümünü kaydet | `x-device-token` başlığı |
| `GET` | `/api/readings?minutes=60` | Panel/grafik verisi | Yok (herkese açık) |
| `GET` | `/api/export?minutes=1440` | CSV indir | Yok (herkese açık) |
| `GET` | `/api/health` | Mod ve yapılandırma durumu | Yok |
| `GET` | `/api/experiment-assets/:id` | Saksı fotoğrafı veya PDF raporu | Yok (herkese açık) |
| `POST` | `/api/editor/session` | Düzenleme girişi | Ortak parola |
| `POST` | `/api/editor/logout` | Düzenleme çıkışı | Düzenleme oturumu |
| `PATCH` | `/api/pots/:id` | Saksı profilini güncelle | Düzenleme oturumu |
| `POST` | `/api/pots/:id/weights` | Tartım ekle | Düzenleme oturumu |
| `PATCH`, `DELETE` | `/api/pots/:id/weights/:weightId` | Tartımı düzenle veya sil | Düzenleme oturumu |
| `POST` | `/api/lab-results` | Laboratuvar sonucu ekle | Düzenleme oturumu |
| `PATCH`, `DELETE` | `/api/lab-results/:id` | Laboratuvar sonucunu düzenle veya sil | Düzenleme oturumu |
| `POST` | `/api/waterings` | Sulama kaydı ekle | Düzenleme oturumu |
| `PATCH`, `DELETE` | `/api/waterings/:id` | Sulama kaydını düzenle veya sil | Düzenleme oturumu |
| `POST` | `/api/pump-calibrations` | Pompa debisi denemesi ekle | Düzenleme oturumu |
| `PATCH`, `DELETE` | `/api/pump-calibrations/:id` | Debi denemesini düzenle veya sil | Düzenleme oturumu |

`/pots/:id` ve `/api/pots/:id` içindeki kimlik sabit elektrot kanalıdır (1–6),
sonradan değiştirilebilen saksı numarası değildir.

### `POST /api/ingest`

```http
POST /api/ingest
Content-Type: application/json
x-device-token: <INGEST_TOKEN>
```

```json
{
  "deviceId": "esp32-main",
  "sampleId": "esp32-main-1A2B3C4D-42",
  "recordedAt": "2026-12-14T12:34:56Z",
  "soilTempC": 21.4,
  "soilMoisture": 48.2,
  "airTempC": 23.1,
  "airHumidity": 51.0,
  "electrodeMv": [641.2, 522.8, 705.4, 498.1, 612.0, 570.3]
}
```

- `electrodeMv` altı sayı içermelidir; sıra 1.–6. saksıdır.
- `soilMoisture` yüzdedir (0–100).
- `recordedAt` yoksa, `null` ise veya saat henüz eşitlenmediyse zamanı sunucu
  atar. 5 dakikadan fazla ileri bir zaman reddedilir.
- `deviceId` gönderilirse sunucudaki `DEVICE_ID` ile aynı olmalıdır; farklı
  değer `409 device_mismatch` döner (panel tek cihazı izler).
- `sampleId` cihaz başına benzersizdir; aynı kimlik tekrar gelirse kayıt
  çoğalmaz (idempotent yazma).
- Başarılı yanıt: `2xx` (genellikle `200 {"ok":true}`).
- `401` yanlış/eksik token, `400` geçersiz gövde, `429` hız sınırı (dakikada 300
  istek), `500` beklenmeyen hata, `503` sunucuda token veya veritabanı ayarlı
  değil; ölçüm kaydedilmez.

İsteğe bağlı `status` nesnesi cihazın kendi durumunu bildirir:

```json
"status": {
  "wifiRssi": -61,
  "sdOk": true,
  "tankOk": null,
  "uptimeSeconds": 86400,
  "pendingSamples": 0
}
```

| Alan | Değer | `null` olabilir |
| --- | --- | --- |
| `wifiRssi` | tam sayı, −128 ile 0 arası (dBm) | Evet |
| `sdOk` | `true` / `false` | Evet (takılı değil veya bilinmiyor) |
| `tankOk` | `true` (su yeterli) / `false` (su düşük) | Evet (takılı değil veya bilinmiyor) |
| `uptimeSeconds` | tam sayı, 0 ile 2147483647 arası | Hayır |
| `pendingSamples` | tam sayı, 0 ile 2147483647 arası | Hayır |

`status` gönderilirse beş alanın hepsi bulunmalıdır. Eksik, fazla veya sınır dışı
alan varsa yalnızca durum yok sayılır, ölçüm yine kaydedilir. `status` olmayan
istek yalnızca cihazın son görülme zamanını yeniler; eski durum değerleri 2 dakika
sonra panelde "Son bilinen değer" olarak görünür. Durum yazılamazsa ölçüm yine
kaydedilir.

Örnek:

```bash
curl.exe -X POST "https://<proje>.vercel.app/api/ingest" \
  -H "Content-Type: application/json" \
  -H "x-device-token: <INGEST_TOKEN>" \
  -d "{\"deviceId\":\"esp32-main\",\"sampleId\":\"test-1\",\"soilTempC\":21.4,\"soilMoisture\":48.2,\"airTempC\":23.1,\"airHumidity\":51.0,\"electrodeMv\":[641.2,522.8,705.4,498.1,612.0,570.3]}"
```

### `GET /api/readings?minutes=60`

`minutes` desteklenen aralıklardan biri olmalıdır: `60`, `360`, `1440`,
`10080`. Varsayılan `60`'tır. Yanıt, panelin kullandığı anlık görüntüdür:

```json
{
  "mode": "live",
  "deviceId": "esp32-main",
  "latest": {
    "recordedAt": "2026-12-14T12:34:56.000Z",
    "soilTempC": 21.4,
    "soilMoisture": 48.2,
    "airTempC": 23.1,
    "airHumidity": 51.0,
    "electrodeMv": [641.2, 522.8, 705.4, 498.1, 612.0, 570.3]
  },
  "lastSeenSeconds": 3,
  "readings": [
    {
      "recordedAt": "2026-12-14T12:34:56.000Z",
      "soilTempC": 21.4,
      "soilMoisture": 48.2,
      "airTempC": 23.1,
      "airHumidity": 51.0,
      "electrodeMv": [641.2, 522.8, 705.4, 498.1, 612.0, 570.3]
    }
  ],
  "device": {
    "status": "ready",
    "lastSeenSeconds": 3,
    "statusSeconds": 3,
    "wifiRssi": -61,
    "sdOk": true,
    "tankOk": null,
    "uptimeSeconds": 86400,
    "pendingSamples": 0
  },
  "serverTime": "2026-12-14T12:34:59.000Z"
}
```

`device` demo görünümünde `null`'dır. Cihaz henüz hiç görülmediyse
`{"status":"none"}`, durum okunamadıysa `{"status":"error"}` döner; ölçümler
bundan etkilenmez.

### `GET /api/export?minutes=1440`

`text/csv; charset=utf-8` döndürür. Ayraç `;`, ondalık virgül, satır sonu
CRLF'dir; her satır seçilen aralıktaki bir zaman kovasının ortalamasıdır.
Sütunlar:

```text
zaman;toprak_sicakligi_c;toprak_nemi_yuzde;hava_sicakligi_c;hava_nemi_yuzde;saksi_1_mv;saksi_2_mv;saksi_3_mv;saksi_4_mv;saksi_5_mv;saksi_6_mv
```

### `GET /api/health`

```json
{
  "ok": true,
  "mode": "live",
  "hasDatabase": true,
  "hasIngestToken": true,
  "time": "2026-12-14T12:35:02.000Z"
}
```

Bu yol veritabanına bağlanmayı denemez; yalnızca hangi modun etkin olduğunu ve
gerekli ortam değişkenlerinin tanımlı olup olmadığını bildirir.

## Demo modu

`DEMO_MODE=1` panelin veritabanına ve cihaza ihtiyaç duymadan çalışmasını
sağlar. Grafikler deterministik sentetik serilerle üretilir; sayfa
yenilendiğinde eğriler beklenmedik şekilde zıplamaz. Demo modu öğretmene
cihazı kurmadan uygulamayı göstermek ve arayüz geliştirmek için vardır.
Demo görünümünde saksı profili, tartım, sulama, cihaz durumu ve laboratuvar
sonucu gösterilmez.

Gerçek ölçümler için `DEMO_MODE=0` yapın, `DATABASE_URL` ve `INGEST_TOKEN`
tanımlayın, ESP32'yi aynı token ile yapılandırın. `DEMO_MODE` yalnızca açılışta
hangi görünümün seçili olacağını belirler: `1` demo, `0` canlı. Veritabanı
tanımlıysa cihazdan gelen ölçümler demo görünümünde de kaydedilir ve üst
çubuktaki **Canlı** düğmesiyle görüntülenir.

## Bilinen sınırlar

- **Bütün kayıtlar herkese açıktır.** Parola yalnızca düzenlemeyi korur. Adresi
  bilen herkes sensör verilerini, CSV'yi, saksı profillerini, tartımları,
  sulamaları, laboratuvar sonuçlarını, yüklenen fotoğraf ve PDF'leri ve **ölçen
  veya sulayan kişilerin adlarını** görebilir. Kişisel veya gizli bilgi
  yüklemeyin; kişi adı yerine gerekirse takma ad kullanın.
- **Düzenleme parolası ortaktır.** Kişi bazlı hesap veya yetki yoktur; bir
  kaydı kimin değiştirdiği tutulmaz.
- **Dosyalar en fazla 4 MB olabilir.** Laboratuvar raporu PDF, saksı fotoğrafı
  JPEG, PNG veya WebP olmalıdır. PDF yüklendiği gibi saklanır, belge içindeki
  kişisel bilgiler silinmez.
- **ESP32 ADC'si sınırlıdır.** Dahili ADC 12 bittir, WiFi açıkken gürültülüdür
  ve ADC2 pinleri kullanılamaz. Bu yüzden altı elektrot için ADS1115
  önerilir; `USE_ADS1115 0` yalnızca hızlı test içindir ve toprak nemi
  okunamaz.
- **Hız sınırı sunucu örneği başına bellektedir.** Upstash tanımlı değilse
  Vercel'in birden çok örneği/soğuk başlangıcı sayaçları sıfırlayabilir.
  Kalıcı ve global sınır için Upstash Redis kullanın.
- **Tek cihaz varsayılır.** Panel `DEVICE_ID` ile tek bir cihazı izler;
  çoklu cihaz yönetimi ve kullanıcı hesabı yoktur. Kimlik değişirse eski
  kimlikle gelen ölçümler saklanır ama sitede görünmez.
- **0 mV "okunamadı" sayılır.** Cihaz okuyamadığı kanal için tam 0 gönderir;
  bu değerler ortalamalara katılmaz, ham veride durur.
- **Elektrot gerilimi görecelidir.** Bakır/çinko gerilimi toprak nemi,
  tuzluluk, sıcaklık ve elektrot yüzeyine göre değişir; değerler laboratuvar
  ölçümü değil, deneysel karşılaştırmadır.
- **Firmware varsayılan olarak sertifika doğrulamaz.** `setInsecure()`
  bağlantıyı şifreler ama sunucu kimliğini doğrulamaz; CA sabitleme adımları
  firmware README'sindedir.

## Klasör yapısı

```text
src/app            sayfalar ve API route'ları
src/components     panel bileşenleri
src/lib            veri, demo, biçimlendirme ve hesaplar
prisma             şema ve migration'lar
scripts            düzenleme parolası hash betiği
tests              Node test dosyaları
firmware/          ESP32 sketch'i ve Türkçe kurulum kılavuzu
```

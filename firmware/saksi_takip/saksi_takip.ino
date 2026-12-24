/*
 * Saksı Takip — ESP32 firmware
 * ---------------------------------------------------------------------------
 * Altı saksıdaki bakır/çinko elektrot çiftlerinin milivolt değerlerini,
 * toprak sıcaklığını (DS18B20), toprak nemini (kapasitif sensör) ve hava
 * sıcaklığı/nemini (DHT22) ölçer; 5 saniyede bir HTTPS ile gönderir.
 *
 * Varsayılan kablolama (USE_ADS1115 1):
 *   DS18B20 data ................ GPIO 4   (4.7 kΩ pull-up, 3.3 V)
 *   DHT22 data .................. GPIO 27  (10 kΩ pull-up, 3.3 V)
 *   Toprak nemi analog çıkış .... GPIO 34  (ADC1, yalnızca giriş)
 *   ADS1115 #1 SDA / SCL ........ GPIO 21 / GPIO 22
 *   ADS1115 #1 ADDR -> GND ...... 0x48, A0..A3 = 1..4. saksı
 *   ADS1115 #2 ADDR -> 3.3 V .... 0x49, A0..A1 = 5..6. saksı
 *   Durum LED'i ................. GPIO 2   (kart üzerindeki LED)
 *
 * İsteğe bağlı parçalar (varsayılan kapalı):
 *   USE_SD_CARD 1 ... SCK 18, MISO 19, MOSI 23, CS 25 (gönderilemeyen örnekler)
 *   USE_TANK_SENSOR 1 ... GPIO 26 (su deposu seviye anahtarı, yalnızca okunur)
 *
 * Bu firmware pompayı çalıştırmaz: pompa yalnızca kendi fiziksel düğmesiyle
 * başlar. Sunucu yanıtının gövdesi yalnızca seri porta yazılır, yorumlanmaz.
 *
 * USE_ADS1115 0 yalnızca hızlı bir test içindir: altı elektrot doğrudan
 * ADC1 pinlerine (32, 33, 34, 35, 36, 39) bağlanır. Bu durumda ADC1'de boş
 * pin kalmadığı için toprak nemi okunamaz (JSON'da null gider). Toprak nemi
 * de analog olacaksa varsayılan ADS1115 kurulumu kullanılmalıdır.
 *
 * Gizli bilgiler secrets.h dosyasındadır. secrets.example.h dosyasını
 * secrets.h olarak kopyalayıp WiFi bilgilerini ve INGEST_TOKEN değerini
 * doldurun. secrets.h .gitignore içindedir, depoya eklenmemelidir.
 */

#include <Arduino.h>
#include <math.h>
#include <string.h>

/* ======================= 1) GİZLİ BİLGİLER ============================== */
#if __has_include("secrets.h")
#include "secrets.h"
#endif

#ifndef WIFI_SSID
#define WIFI_SSID "wifi-adi"
#endif

#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD "wifi-sifresi"
#endif

#ifndef API_URL
#define API_URL "https://proje-adiniz.vercel.app/api/ingest"
#endif

#ifndef INGEST_TOKEN
#define INGEST_TOKEN "openssl-rand-hex-32-ile-uretilen-anahtar"
#endif

/* ======================= 2) GENEL AYARLAR =============================== */
#define DEVICE_ID "esp32-main"
#define SAMPLE_INTERVAL_MS 5000

/*
 * 1 = altı elektrot ADS1115 ile (önerilen, varsayılan)
 * 0 = altı elektrot doğrudan ESP32 ADC1 ile (hızlı test, gürültülü)
 */
#define USE_ADS1115 1

/* I2C (yalnızca USE_ADS1115 1 iken) */
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22
#define ADS1115_ADDR_1 0x48
#define ADS1115_ADDR_2 0x49

/* Sensör pinleri */
#define PIN_DS18B20 4
#define PIN_DHT22 27
#define DHT_TYPE DHT22
#define PIN_LED 2
#define LED_ACTIVE_HIGH 1

#if USE_ADS1115
#define PIN_SOIL_MOISTURE 34
#define SOIL_MOISTURE_AVAILABLE 1
#else
#define PIN_SOIL_MOISTURE -1
#define SOIL_MOISTURE_AVAILABLE 0
#endif

/*
 * Yalnızca USE_ADS1115 0 iken kullanılır. Bu pinlerin tamamı ADC1'dir;
 * ADC2 WiFi açıkken kullanılamaz. 34/35/36/39 yalnızca giriş pinleridir.
 */
static const uint8_t ELECTRODE_PINS[6] = {32, 33, 34, 35, 36, 39};

/*
 * SD kart: 1 = gönderilemeyen örnekler kartta saklanır, sonra gönderilir.
 * Kart takılı olduğundan emin olunana kadar 0 kalmalıdır.
 *
 * 18/19/23 ESP32'nin donanımsal VSPI pinleridir. CS için alışılmış GPIO 5
 * bir açılış (strapping) pinidir; bu yüzden boştaki GPIO 25 seçildi.
 */
#ifndef USE_SD_CARD
#define USE_SD_CARD 0
#endif
#define PIN_SD_SCK 18
#define PIN_SD_MISO 19
#define PIN_SD_MOSI 23
#define PIN_SD_CS 25
#define SD_SPI_HZ 4000000

/*
 * Su deposu seviye anahtarı: 1 = takılı. GPIO 26 açılış pini değildir, dahili
 * pull-up'ı vardır ve iki elektrot modunda da boştur. TANK_OK_LEVEL, depoda
 * yeterli su varken pinde okunan seviyedir (anahtar GND'ye kapanıyorsa LOW).
 */
#ifndef USE_TANK_SENSOR
#define USE_TANK_SENSOR 0
#endif
#define PIN_TANK_LEVEL 26
#define TANK_PIN_MODE INPUT_PULLUP
#define TANK_OK_LEVEL LOW
#define TANK_DEBOUNCE_MS 1000
#define TANK_DEBOUNCE_POLLS 20

/* Toprak nemi kalibrasyonu (ham ADC değerleri, 0..4095) */
#define SOIL_DRY_RAW 2900
#define SOIL_WET_RAW 1300
#define SOIL_ADC_SAMPLES 8

/* Elektrot okuma: 8 örnek, en küçük/en büyük atılır, kalan 6 ortalanır. */
#define ELECTRODE_SAMPLES 8

/* Zamanlama */
#define DHT_MIN_INTERVAL_MS 2500
#define DS18B20_RESOLUTION 12
#define WIFI_SETUP_TIMEOUT_MS 10000
#define WIFI_RETRY_INTERVAL_MS 10000
#define LED_BLINK_INTERVAL_MS 250

/* HTTP: iki deneme toplamda ~10 saniyeyi geçmez. */
#define HTTP_ATTEMPT_TIMEOUT_MS 4000
#define HTTP_TOTAL_BUDGET_MS 9500
#define HTTP_RETRY_DELAY_MS 600
#define HTTP_HANDSHAKE_TIMEOUT_S 5
#define HTTP_PREVIEW_BYTES 120
#define HTTP_PREVIEW_TIMEOUT_MS 300

/*
 * Sunucu sınırı dakikada 30 istektir. Canlı gönderim ve yeniden denemeler
 * dahil hiçbir istek, son 60 saniyede 24 isteği aşacak şekilde başlatılmaz.
 */
#define HTTP_RATE_CEILING 24
#define HTTP_RATE_WINDOW_MS 60000
#define POST_RATE_LIMITED -1000  // postPayload: istek hiç gönderilmedi

#if !USE_SD_CARD
#define SAMPLE_CATCH_UP_MS 0
#endif

#if USE_SD_CARD
/*
 * Kuyruk: her örnek 512 baytlık (bir SD sektörü) sabit bir kayıttır.
 * 120960 kayıt yaklaşık 62 MB tutar.
 */
#define QUEUE_RECORD_BYTES 512
#define QUEUE_SEGMENT_RECORDS 512
#define QUEUE_MAX_RECORDS 120960UL
#define REJECTED_MAX_BYTES (4UL * 1024UL * 1024UL)
#define SD_MOUNT_POINT "/sd"
#define SD_CHECK_INTERVAL_MS 60000
#define SD_RETRY_MIN_MS 5000
#define SD_RETRY_MAX_MS 60000

#define BACKLOG_MAX_PER_CYCLE 1
#define BACKLOG_RATE_RESERVE 2  // canlı örneğe ayrılan istek payı
#define BACKLOG_MIN_SLACK_MS 2000
#define BACKLOG_TIMEOUT_MS 2500
#define BACKLOG_HANDSHAKE_TIMEOUT_S 2

/*
 * Yavaş bağlantı: kuyruk bu kadar döngü ilerlemezse sıradaki döngü kuyruğa
 * ayrılır. İkinci kayıt, sıradaki ölçümü en fazla bu kadar geciktirecekse gider.
 */
#define BACKLOG_STALL_CYCLES 2
#define BACKLOG_MAX_OVERRUN_MS 2000
#define SAMPLE_CATCH_UP_MS BACKLOG_MAX_OVERRUN_MS

/*
 * Sunucu diğer örnekleri kabul ederken sürekli hata alan kayıt için bütçe.
 * Sayım, hatadan önceki ve sonraki bu süre içinde 2xx görülürse yapılır.
 */
#define POISON_MIN_ATTEMPTS 10
#define POISON_MIN_SECONDS 1800
#define POISON_EVIDENCE_MS 60000
#define POISON_VERDICT 99999  // sunucu kalıcı olarak reddetti

/*
 * Kısa veya kayıp görünen baş dosya: aynı durum en az bu kadar bağlanmada ve
 * en az iki ayrı açılışta görülmeden kalıcı bozukluk sayılmaz.
 */
#define BAD_MIN_SIGHTINGS 3
#define BAD_MIN_BOOTS 2
#define BAD_RESTART_AFTER_MS 1800000UL        // kanıt için kendini yeniden başlatma
#define BAD_RESTART_AGAIN_AFTER_MS 86400000UL  // önceki açılış da yazılımla olduysa
#define TAIL_SHRINK_RETRIES 5

/* Hızlı yeniden başlatmada önceki açılışın istekleri bilinmez; kuyruk bekler. */
#define REPLAY_BOOT_HOLDOFF_MS HTTP_RATE_WINDOW_MS

/* Hata sonrası bekleme: her hatada iki katına çıkar. */
#define BACKOFF_MIN_MS 10000
#define BACKOFF_SLOW_MIN_MS 60000  // 401 ve 429
#define BACKOFF_MAX_MS 120000
#endif

/* ======================= 3) KÜTÜPHANELER ================================ */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <time.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <DHT.h>
#if USE_ADS1115
#include <Wire.h>
#include <Adafruit_ADS1X15.h>
#endif
#if USE_SD_CARD
#include <FS.h>
#include <SPI.h>
#include <SD.h>
#include <dirent.h>
#include <errno.h>
#include <sys/stat.h>
#endif

/* ======================= 4) NESNELER =================================== */
OneWire oneWire(PIN_DS18B20);
DallasTemperature sensors(&oneWire);
DHT dht(PIN_DHT22, DHT_TYPE);

#if USE_ADS1115
Adafruit_ADS1115 ads1;
Adafruit_ADS1115 ads2;
bool ads1Ready = false;
bool ads2Ready = false;
#endif

// Arduino IDE ürettiği fonksiyon bildirimlerini ilk fonksiyondan önceye koyar;
// dönüş tipi olan enum'lar bu yüzden burada durmalıdır.
enum PathState { PATH_ERROR, PATH_ABSENT, PATH_FOUND };
enum HeadVerdict { HEAD_FAULT, HEAD_HELD, HEAD_ACCEPTED };
enum RebuildResult { REBUILD_FAILED, REBUILD_AGAIN, REBUILD_DONE };

struct Sample {
  char sampleId[64];
  char recordedAt[24];
  bool hasTime;
  float soilTempC;
  float soilMoisture;
  float airTempC;
  float airHumidity;
  float electrodeMv[6];
};

#if USE_SD_CARD
struct Backoff {
  uint32_t delayMs;
  uint32_t startedAt;
};

static const char QUEUE_DIR[] = "/saksi";
static const char ACK_PATH[] = "/saksi/ack.log";
static const char ACK_NEW_PATH[] = "/saksi/ack.new";
static const char TRIES_PATH[] = "/saksi/try.log";
static const char BAD_PATH[] = "/saksi/bad.log";
static const char REJECTED_PATH[] = "/saksi/red.txt";
static const char REJECTED_OLD_PATH[] = "/saksi/red.old";

bool sdReady = false;      // kart bağlı ve son işlem başarılı
bool sdSeen = false;       // kart bu açılışta en az bir kez bağlandı
uint32_t lastSdCheck = 0;
uint32_t sdRetryMs = SD_RETRY_MIN_MS;

/*
 * Kuyruk headSeg..tailSeg dosyalarından oluşur; ikisi eşit ve tailCount 0 ise
 * boştur. Dosya numaraları hep artar, kuyruk boşalınca da yeniden kullanılmaz.
 */
uint32_t headSeg = 1;
uint32_t tailSeg = 1;
bool headStale = false;    // baştaki, ack.log'daki yerden eski, yeniden görünen dosya
uint32_t headIndex = 0;    // baştaki dosyada gönderilmiş kayıt sayısı
uint32_t tailCount = 0;    // sondaki dosyada bulunan kayıt sayısı
uint32_t pendingCount = 0;

/* Baş dosya şüpheli: kart yazmaya açık kalır, baştan gönderim durur. */
bool headHeld = false;
uint32_t heldSince = 0;
uint32_t badOrdinal = 0;     // bad.log içinde bu açılışın sırası (0: henüz yok)
uint8_t badSightings = 0;    // şüpheli durumun bu açılışta yazılan gözlemi
uint32_t setAsideCount = 0;  // kalıcı bozuk sayılıp kenara alınan dosya

/* Kalıcı kısa olduğu kanıtlanan baş dosya: okunabilen kayıtları gönderilir. */
bool headShort = false;
size_t headBytes = 0;

/* Sondaki dosyanın bu açılışta bilinen boyu; geçici kısa okumayı yakalar. */
uint32_t knownTailSeg = 0;
uint32_t knownTailCount = 0;
uint8_t tailShrinkSeen = 0;

uint32_t bootedAt = 0;
char recordBuffer[QUEUE_RECORD_BYTES + 1];
uint32_t headCrc = 0;      // recordBuffer'a okunan baş kaydın kimliği

/* CRC'si tutmayan kayıt; kart yeniden bağlandıktan sonra da tutmazsa atlanır. */
uint32_t suspectSeg = 0;
uint32_t suspectIndex = 0;

/* Baş kaydın deneme bütçesi (try.log ile kartta da tutulur). */
bool triesLoaded = false;
uint32_t triesCrc = 0;
uint32_t triesCount = 0;
uint32_t triesSeconds = 0;
int triesStatus = 0;
bool triesTimed = false;   // triesLastAt bu açılışta ayarlandı
uint32_t triesLastAt = 0;
bool failurePending = false;  // hata, sonraki 2xx ile doğrulanmayı bekliyor
uint32_t failureAt = 0;

bool acceptedOnce = false;
uint32_t lastAcceptedAt = 0;

/* Reddedildiği bilinen kayıt; red.txt yazılamasa da yeniden POST edilmez. */
int rejectedStatus = 0;
uint32_t rejectedCrc = 0;

uint32_t noClockCount = 0;  // saat olmadığı için saklanamayan örnek

Backoff liveBackoff = {0, 0};
Backoff backlogBackoff = {0, 0};
uint8_t backlogQuota = 0;
uint8_t stalledCycles = 0;
#endif

uint32_t requestTimes[HTTP_RATE_CEILING];
uint32_t requestTotal = 0;
uint32_t lastRequestMs = 0;  // son tamamlanan isteğin süresi
uint32_t lostCount = 0;      // gönderilemeyen ve saklanamayan örnek

#if USE_TANK_SENSOR
int tankRawLevel = -1;
int tankStableLevel = -1;  // -1: henüz kararlı okuma yok
uint32_t tankChangedAt = 0;
uint8_t tankPolls = 0;
#endif

/* deviceId + "-" + 16 hane + "-" + en çok 10 hane, sampleId'ye sığmalıdır. */
static_assert(sizeof(DEVICE_ID) + 27 < sizeof(Sample::sampleId), "DEVICE_ID en fazla 35 karakter");
uint32_t bootIdHigh = 0;
uint32_t bootIdLow = 0;
uint32_t sampleCounter = 0;
uint32_t nextSampleAt = 0;
uint32_t lastWiFiAttempt = 0;
uint32_t lastLedToggle = 0;
uint32_t lastDhtReadAt = 0;
float lastAirTemp = NAN;
float lastAirHumidity = NAN;
int lastSoilRaw = -1;
bool postFailed = false;
bool ledBlinkState = false;
bool wasWiFiConnected = false;

/* ======================= 5) YARDIMCI FONKSİYONLAR ====================== */
void ledWrite(bool on) {
#if LED_ACTIVE_HIGH
  digitalWrite(PIN_LED, on ? HIGH : LOW);
#else
  digitalWrite(PIN_LED, on ? LOW : HIGH);
#endif
}

float clampFloat(float value, float low, float high) {
  if (value < low) return low;
  if (value > high) return high;
  return value;
}

/*
 * 8 örneği sıralar, en küçük ve en büyük değeri atar, kalan 6 değerin
 * ortalamasını döndürür. Tek bir sıçramanın sonucu bozmasını engeller.
 */
float trimmedMean(float *values, uint8_t count) {
  for (uint8_t i = 1; i < count; i++) {
    float key = values[i];
    int8_t j = (int8_t)(i - 1);
    while (j >= 0 && values[j] > key) {
      values[j + 1] = values[j];
      j--;
    }
    values[j + 1] = key;
  }

  float sum = 0.0f;
  for (uint8_t i = 1; i < count - 1; i++) {
    sum += values[i];
  }
  return sum / (float)(count - 2);
}

/* JSON sayı üretir; NaN/Inf değerleri JSON'da null olur. */
String jsonFloat(float value, uint8_t decimals) {
  if (!isfinite(value)) return F("null");
  char buffer[24];
  dtostrf(value, 0, decimals, buffer);
  return String(buffer);
}

/* Cihaz saati UTC ise ISO8601 üretir; NTP oturmadıysa false döner. */
bool iso8601Utc(char *out, size_t outSize) {
  time_t now = time(nullptr);
  if (now < 1700000000) return false;  // 2023-11'den önceyse saat ayarlanmamıştır.

  struct tm utc;
  if (gmtime_r(&now, &utc) == nullptr) return false;
  return strftime(out, outSize, "%Y-%m-%dT%H:%M:%SZ", &utc) > 0;
}

/*
 * DS18B20: dönüşümü beklemeden önceki dönüşümün sonucunu okur ve bir
 * sonraki dönüşümü başlatır. 5 s'lik döngüde dönüşüm süresi (750 ms) fazlasıyla yeter.
 */
float readSoilTemperatureC() {
  float value = sensors.getTempCByIndex(0);
  sensors.requestTemperatures();

  if (value == DEVICE_DISCONNECTED_C || !isfinite(value)) return NAN;
  if (value < -55.0f || value > 125.0f) return NAN;
  return value;
}

/* DHT22 en fazla 2 s'de bir okunabilir; 5 s'lik döngüde ek bekleme gerekmez. */
void readAir(float &tempC, float &humidity) {
  uint32_t now = millis();
  if (lastDhtReadAt != 0 && (now - lastDhtReadAt) < DHT_MIN_INTERVAL_MS) {
    tempC = lastAirTemp;
    humidity = lastAirHumidity;
    return;
  }
  lastDhtReadAt = now;

  float t = dht.readTemperature();
  float h = dht.readHumidity();

  if (!isfinite(t) || !isfinite(h) || t < -40.0f || t > 80.0f || h < 0.0f || h > 100.0f) {
    // Önceki değeri yeni ölçüm gibi göndermemek için null'a düşürülür.
    lastAirTemp = NAN;
    lastAirHumidity = NAN;
    tempC = NAN;
    humidity = NAN;
    return;
  }

  lastAirTemp = t;
  lastAirHumidity = h;
  tempC = t;
  humidity = h;
}

float readSoilMoisturePercent() {
#if SOIL_MOISTURE_AVAILABLE
  float samples[SOIL_ADC_SAMPLES];
  for (uint8_t i = 0; i < SOIL_ADC_SAMPLES; i++) {
    samples[i] = (float)analogRead(PIN_SOIL_MOISTURE);
  }

  float raw = trimmedMean(samples, SOIL_ADC_SAMPLES);
  lastSoilRaw = (int)lroundf(raw);

  float span = (float)SOIL_DRY_RAW - (float)SOIL_WET_RAW;
  if (fabsf(span) < 1.0f) return NAN;

  float percent = ((float)SOIL_DRY_RAW - raw) * 100.0f / span;
  return clampFloat(percent, 0.0f, 100.0f);
#else
  lastSoilRaw = -1;
  return NAN;
#endif
}

#if USE_ADS1115
float readAdsChannelMv(Adafruit_ADS1115 &ads, uint8_t channel) {
  float samples[ELECTRODE_SAMPLES];
  for (uint8_t i = 0; i < ELECTRODE_SAMPLES; i++) {
    int16_t raw = ads.readADC_SingleEnded(channel);
    if (raw < 0) raw = 0;  // single-ended modda negatif değer beklenmez.
    samples[i] = ads.computeVolts(raw) * 1000.0f;
  }
  return trimmedMean(samples, ELECTRODE_SAMPLES);
}
#endif

/*
 * Elektrot gerilimi mV cinsinden döner. Donanım yoksa/okuma başarısızsa 0.0
 * döner: sunucu şeması electrodeMv dizisinde null kabul etmez, dizi her
 * zaman altı sayı olmalıdır. 0 değeri serial logda ayrıca uyarı üretir.
 */
float readElectrodeMv(uint8_t index) {
  float mv = 0.0f;

#if USE_ADS1115
  if (index < 4) {
    if (!ads1Ready) return 0.0f;
    mv = readAdsChannelMv(ads1, index);
  } else {
    if (!ads2Ready) return 0.0f;
    mv = readAdsChannelMv(ads2, (uint8_t)(index - 4));
  }
#else
  float samples[ELECTRODE_SAMPLES];
  for (uint8_t i = 0; i < ELECTRODE_SAMPLES; i++) {
    samples[i] = (float)analogReadMilliVolts(ELECTRODE_PINS[index]);
  }
  mv = trimmedMean(samples, ELECTRODE_SAMPLES);
#endif

  if (!isfinite(mv) || mv < 0.0f) mv = 0.0f;
  if (mv > 4096.0f) mv = 4096.0f;  // ADS1115 ±4.096 V tam ölçek.
  return roundf(mv * 10.0f) / 10.0f;  // 0.1 mV
}

#if USE_TANK_SENSOR
/*
 * Seviye, hem süre hem de okuma sayısı dolunca kabul edilir. HTTP isteği
 * loop'u birkaç saniye durdurabildiği için yalnızca süreye bakmak yetmez.
 */
void updateTankSensor() {
  const int level = digitalRead(PIN_TANK_LEVEL);
  const uint32_t now = millis();

  if (level != tankRawLevel) {
    tankRawLevel = level;
    tankChangedAt = now;
    tankPolls = 0;
    return;
  }

  if (tankPolls < TANK_DEBOUNCE_POLLS) tankPolls++;
  if (tankPolls < TANK_DEBOUNCE_POLLS || (now - tankChangedAt) < TANK_DEBOUNCE_MS) return;

  if (tankStableLevel != level) {
    tankStableLevel = level;
    Serial.printf("[DEPO] su seviyesi: %s\n", level == TANK_OK_LEVEL ? "yeterli" : "düşük");
  }
}
#endif

/*
 * Durum alanları. null = parça takılı değil ya da okunamıyor; takılı olmayan
 * bir parça asla sağlam (true) veya arızalı (false) gösterilmez.
 */
const char *sdStatusJson() {
#if USE_SD_CARD
  if (sdReady && !headHeld) return "true";
  return sdSeen ? "false" : "null";  // hiç görülmeyen kart takılı değil sayılır.
#else
  return "null";
#endif
}

const char *tankStatusJson() {
#if USE_TANK_SENSOR
  if (tankStableLevel < 0) return "null";
  return tankStableLevel == TANK_OK_LEVEL ? "true" : "false";
#else
  return "null";
#endif
}

String buildStatusJson() {
  uint32_t pending = 0;
#if USE_SD_CARD
  if (sdReady) pending = pendingCount;  // kart bağlı değilken sayı bilinmez.
#endif

  // RSSI bağlı değilken 0 döner; gerçek değer her zaman negatiftir.
  const int rssi = WiFi.status() == WL_CONNECTED ? (int)WiFi.RSSI() : 0;
  char rssiText[8] = "null";
  if (rssi < 0) snprintf(rssiText, sizeof(rssiText), "%d", rssi);

  // millis() 49,7 günde sıfırlanır; esp_timer sıfırlanmaz.
  const unsigned long uptime = (unsigned long)(esp_timer_get_time() / 1000000);

  char buffer[160];
  snprintf(buffer, sizeof(buffer),
           "{\"wifiRssi\":%s,\"sdOk\":%s,\"tankOk\":%s,\"uptimeSeconds\":%lu,"
           "\"pendingSamples\":%lu}",
           rssiText, sdStatusJson(), tankStatusJson(), uptime, (unsigned long)pending);
  return String(buffer);
}

/*
 * includeStatus yalnızca canlı gönderimde true'dur. Karttan gönderilen eski
 * örnekler durum taşımaz; yoksa sunucudaki güncel durumu ezebilirlerdi.
 */
String buildPayload(const Sample &sample, bool includeStatus) {
  String body;
  body.reserve(560);

  body += F("{\"deviceId\":\"");
  body += DEVICE_ID;
  body += F("\",\"sampleId\":\"");
  body += sample.sampleId;
  body += F("\",\"recordedAt\":");

  if (sample.hasTime) {
    body += '"';
    body += sample.recordedAt;
    body += '"';
  } else {
    body += F("null");
  }

  body += F(",\"soilTempC\":");
  body += jsonFloat(sample.soilTempC, 2);
  body += F(",\"soilMoisture\":");
  body += jsonFloat(sample.soilMoisture, 1);
  body += F(",\"airTempC\":");
  body += jsonFloat(sample.airTempC, 2);
  body += F(",\"airHumidity\":");
  body += jsonFloat(sample.airHumidity, 1);

  body += F(",\"electrodeMv\":[");
  for (uint8_t i = 0; i < 6; i++) {
    if (i > 0) body += ',';
    body += jsonFloat(sample.electrodeMv[i], 1);
  }
  body += ']';

  if (includeStatus) {
    body += F(",\"status\":");
    body += buildStatusJson();
  }
  body += '}';

  return body;
}

void logSample(const Sample &sample) {
  Serial.printf("[ORNEK] %s | id=%s\n", sample.hasTime ? sample.recordedAt : "saat-yok",
                sample.sampleId);
  Serial.printf("        toprak=%.2f C, nem=%%%.1f (ham ADC %d) | hava=%.2f C, %%%.1f\n",
                sample.soilTempC, sample.soilMoisture, lastSoilRaw, sample.airTempC,
                sample.airHumidity);
  Serial.print("        elektrot mV: ");
  bool zeroElectrode = false;
  for (uint8_t i = 0; i < 6; i++) {
    if (i > 0) Serial.print(", ");
    Serial.print(sample.electrodeMv[i], 1);
    if (sample.electrodeMv[i] <= 0.0f) zeroElectrode = true;
  }
  Serial.println();
  if (zeroElectrode) {
    Serial.println("        [UYARI] 0.0 mV: ADS1115 bulunamadı veya elektrot boşta/ters.");
  }
}

bool isSuccess(int status) {
  return status >= 200 && status < 300;
}

/* Son 60 saniyede (tavan - reserve) istekten azı başlatıldıysa true döner. */
bool rateAllows(uint8_t reserve) {
  const uint32_t limit = HTTP_RATE_CEILING - reserve;
  if (requestTotal < limit) return true;
  const uint32_t startedAt = requestTimes[(requestTotal - limit) % HTTP_RATE_CEILING];
  return (millis() - startedAt) >= HTTP_RATE_WINDOW_MS;
}

/*
 * Yanıtın yalnızca ilk baytlarını log için okur. İlk baytı en fazla
 * HTTP_PREVIEW_TIMEOUT_MS bekler, sonra yalnızca hazır olanı alır.
 */
void readPreview(HTTPClient &http, char *out, size_t outSize) {
  size_t length = 0;
  auto *stream = http.getStreamPtr();
  const uint32_t startedAt = millis();
  while (stream != nullptr && length < outSize - 1 &&
         (millis() - startedAt) < HTTP_PREVIEW_TIMEOUT_MS) {
    if (stream->available() > 0) {
      const int value = stream->read();
      if (value < 0) break;
      out[length++] = (value < 32 || value == 127) ? ' ' : (char)value;
    } else if (length > 0 || http.getSize() == 0 || !stream->connected()) {
      break;
    } else {
      delay(5);
    }
  }
  out[length] = '\0';
}

/*
 * Son denemenin HTTP kodunu döndürür; ağ hatasında 0 veya negatiftir. Hız
 * tavanı yüzünden hiç istek gönderilmediyse POST_RATE_LIMITED döner.
 * Yanıt gövdesi yalnızca loglanır, hiçbir işlemi tetiklemez.
 */
int postPayload(const String &body, uint8_t maxAttempts, uint16_t timeoutMs,
                uint8_t handshakeSeconds) {
  if (WiFi.status() != WL_CONNECTED) return 0;

  int status = 0;

  const uint32_t startedAt = millis();

  for (uint8_t attempt = 1; attempt <= maxAttempts; attempt++) {
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("[POST] WiFi bağlantısı yok.");
      return 0;
    }
    if ((millis() - startedAt) >= HTTP_TOTAL_BUDGET_MS) {
      Serial.println("[POST] Toplam süre bütçesi doldu.");
      break;
    }

    if (!rateAllows(0)) {
      Serial.println("[POST] dakikalık istek tavanı doldu.");
      return attempt == 1 ? POST_RATE_LIMITED : status;
    }

    WiFiClientSecure client;
    // Sertifika doğrulaması yapılmaz; gizli anahtar yine HTTPS gövdesinde
    // şifrelenir ancak araya giren bir sunucu taklit edilebilir. Üretimde
    // client.setCACert(ROOT_CA) ile sabitlenmelidir (README'ye bakın).
    client.setInsecure();
    client.setHandshakeTimeout(handshakeSeconds);

    HTTPClient http;
    http.setReuse(false);
    http.setConnectTimeout(timeoutMs);
    http.setTimeout(timeoutMs);

    status = 0;

    if (!http.begin(client, API_URL)) {
      Serial.println("[POST] API_URL başlatılamadı.");
    } else {
      http.addHeader("Content-Type", "application/json");
      http.addHeader("x-device-token", INGEST_TOKEN);

      const uint32_t requestStarted = millis();
      requestTimes[requestTotal % HTTP_RATE_CEILING] = requestStarted;
      requestTotal++;
      status = http.POST(body);
      char preview[HTTP_PREVIEW_BYTES + 1];
      if (status > 0) {
        readPreview(http, preview, sizeof(preview));
      } else {
        snprintf(preview, sizeof(preview), "%s", http.errorToString(status).c_str());
      }
      http.end();
      lastRequestMs = millis() - requestStarted;

      Serial.printf("[POST] deneme %u: HTTP %d (%lu ms) %s\n", attempt, status,
                    (unsigned long)lastRequestMs, preview);

      if (isSuccess(status)) return status;
    }

    if (attempt < maxAttempts) delay(HTTP_RETRY_DELAY_MS);
  }

  return status;
}

#if USE_SD_CARD
/* ----------------------- SD kart kuyruğu --------------------------------
 * /saksi/qNNNNNNNN.dat : 512 baytlık kayıtlar (CRC32 + JSON + boşluk + \n)
 * /saksi/ack.log       : baştaki dosya ve biten kayıt sayısı (sona ekleme)
 * /saksi/bad.log       : kısa/kayıp görünen baş dosyanın gözlemleri
 * /saksi/qNNNNNNNN.bNN : kalıcı kısa olduğu için kenara alınan dosya
 * /saksi/try.log       : baştaki kaydın deneme bütçesi (sona ekleme)
 * /saksi/red.txt       : sunucunun kalıcı olarak reddettiği örnekler
 *
 * Okuma hatası "dosya yok" sayılmaz: hata olunca hiçbir şey silinmez, baş
 * ilerlemez, kart arızalı işaretlenir ve yeniden bağlanmadan kullanılmaz.
 *
 * Son dosya dışındaki her dosya tam doludur. Dosya, ancak bittiği ack.log'a
 * yazıldıktan sonra kaldırılır.
 *
 * Elektrik kesintisi: yarım kalan kayıt CRC'den anlaşılır ve atlanır; ack
 * kaybolursa örnek yeniden gönderilir, sunucu aynı sampleId'yi yok sayar.
 */
uint32_t crc32Of(const char *data, size_t length) {
  uint32_t crc = 0xFFFFFFFFUL;
  for (size_t i = 0; i < length; i++) {
    crc ^= (uint8_t)data[i];
    for (uint8_t bit = 0; bit < 8; bit++) {
      crc = (crc >> 1) ^ ((crc & 1) ? 0xEDB88320UL : 0);
    }
  }
  return crc ^ 0xFFFFFFFFUL;
}

void segmentPath(char *out, size_t outSize, uint32_t segment) {
  snprintf(out, outSize, "%s/q%08lu.dat", QUEUE_DIR, (unsigned long)segment);
}

/* Kart hatası: kuyruk durumu, kart yeniden bağlanınca dosyalardan okunur. */
bool sdFail(const char *step) {
  sdReady = false;
  lastSdCheck = millis();
  Serial.printf("[SD] hata: %s. Kart %lu sn sonra yeniden denenecek.\n", step,
                (unsigned long)(sdRetryMs / 1000));
  return false;
}

/*
 * SD.exists() okuma hatasında da false döner. stat() ise nedeni errno ile
 * bildirir: yalnızca ENOENT, üstelik klasör okunabiliyorsa, "yok" demektir.
 */
PathState pathState(const char *path, size_t &size) {
  char full[48];
  struct stat info;
  size = 0;

  snprintf(full, sizeof(full), "%s%s", SD_MOUNT_POINT, path);
  errno = 0;
  if (stat(full, &info) == 0) {
    size = (size_t)info.st_size;
    return PATH_FOUND;
  }
  if (errno != ENOENT) return PATH_ERROR;

  snprintf(full, sizeof(full), "%s%s", SD_MOUNT_POINT, QUEUE_DIR);
  if (stat(full, &info) != 0 || !S_ISDIR(info.st_mode)) return PATH_ERROR;
  return PATH_ABSENT;
}

/* Dosya zaten yoksa da başarılıdır; durum okunamıyorsa hiçbir şey silmez. */
bool removeIfPresent(const char *path) {
  size_t size = 0;
  const PathState state = pathState(path, size);
  if (state == PATH_ABSENT) return true;
  return state == PATH_FOUND && SD.remove(path);
}

/* Sona ekler; kapatma hatası bildirilmediği için boyut ayrıca doğrulanır. */
bool sdAppend(const char *path, const char *data, size_t length) {
  size_t before = 0;
  size_t after = 0;
  if (pathState(path, before) == PATH_ERROR) return false;
  File file = SD.open(path, FILE_APPEND);
  if (!file) return false;
  const size_t written = file.write((const uint8_t *)data, length);
  file.close();
  return written == length && pathState(path, after) == PATH_FOUND && after == before + length;
}

#define SEGMENT_BYTES ((size_t)QUEUE_SEGMENT_RECORDS * QUEUE_RECORD_BYTES)

/*
 * ack.log satırı: dosya no + biten kayıt sayısı. En büyük numaralı dosyanın
 * son satırı kuyruğun başını gösterir ve o dosyanın var olması beklenir.
 * Sayı yerine geçen kodlar:
 *   ACK_SKIPPED + n : dosya kayıp, n kaydı bitmişti. Hiçbir şey silinmez;
 *                     dosya yeniden görünürse n. kayıttan sürer.
 *   ACK_RENAME / ACK_DELETE : bütün kayıtları bitti, dosya kaldırılacak.
 */
#define ACK_COMPACT_BYTES 16384
#define ACK_SKIPPED 90000UL
#define ACK_RENAME 99998UL
#define ACK_DELETE 99999UL

bool writeAckLine(const char *path, uint32_t segment, uint32_t index) {
  char line[32];
  int n = snprintf(line, sizeof(line), "%08lu %05lu ", (unsigned long)segment,
                   (unsigned long)index);
  n += snprintf(line + n, sizeof(line) - n, "%08lX\n", (unsigned long)crc32Of(line, 14));
  return sdAppend(path, line, (size_t)n);
}

bool appendAck(uint32_t segment, uint32_t index) {
  return writeAckLine(ACK_PATH, segment, index);
}

/*
 * ack.log'u tek satıra indirir. Yeni dosya hazır olmadan eskisi silinmez;
 * arada elektrik kesilirse loadAck() ack.new'den sürer.
 */
bool compactAck(uint32_t segment, uint32_t index) {
  return removeIfPresent(ACK_NEW_PATH) && writeAckLine(ACK_NEW_PATH, segment, index) &&
         removeIfPresent(ACK_PATH) && SD.rename(ACK_NEW_PATH, ACK_PATH);
}

/* Kuyruğun yeni başını yazar. Eski satırlar, dosya büyüyene kadar korunur. */
bool recordHead(uint32_t segment) {
  size_t size = 0;
  if (pathState(ACK_PATH, size) == PATH_ERROR) return false;
  return size < ACK_COMPACT_BYTES ? appendAck(segment, 0) : compactAck(segment, 0);
}

/*
 * wanted 0 ise en büyük numaralı dosyanın, değilse o dosyanın son satırını
 * okur. Satır yoksa ackSegment 0 kalır.
 */
bool loadAck(uint32_t wanted, uint32_t &ackSegment, uint32_t &ackIndex) {
  ackSegment = 0;
  ackIndex = 0;
  size_t size = 0;
  PathState state = pathState(ACK_PATH, size);
  if (state == PATH_ABSENT) {
    state = pathState(ACK_NEW_PATH, size);
    if (state == PATH_FOUND && !SD.rename(ACK_NEW_PATH, ACK_PATH)) return false;
  } else if (state == PATH_FOUND && !removeIfPresent(ACK_NEW_PATH)) {
    return false;
  }
  if (state != PATH_FOUND) return state == PATH_ABSENT;

  File file = SD.open(ACK_PATH, FILE_READ);
  if (!file) return false;
  char line[25];
  bool damaged = (size % 24) != 0;
  for (size_t i = 0; i < size / 24; i++) {
    if (file.read((uint8_t *)line, 24) != 24) {
      file.close();
      return false;
    }
    line[24] = '\0';
    unsigned long segment = 0, index = 0, crc = 0;
    if (sscanf(line, "%8lu %5lu %8lX", &segment, &index, &crc) != 3 ||
        (uint32_t)crc != crc32Of(line, 14)) {
      damaged = true;
      break;  // Eksik ack yalnızca yinelenen gönderime yol açar.
    }
    if (wanted == 0 ? segment < ackSegment : segment != wanted) continue;
    ackSegment = (uint32_t)segment;
    ackIndex = (uint32_t)index;
  }
  file.close();

  if (damaged && wanted == 0) {
    return ackSegment > 0 ? compactAck(ackSegment, ackIndex) : SD.remove(ACK_PATH);
  }
  return true;
}

/* Bozuk dosyayı silmek yerine boş bir .bNN adına taşır. */
bool setAsideSegment(uint32_t segment) {
  char from[32];
  char to[32];
  segmentPath(from, sizeof(from), segment);
  for (uint8_t n = 0; n < 100; n++) {
    size_t size = 0;
    snprintf(to, sizeof(to), "%s/q%08lu.b%02u", QUEUE_DIR, (unsigned long)segment, n);
    const PathState state = pathState(to, size);
    if (state == PATH_ERROR) return false;
    if (state == PATH_FOUND && n < 99) continue;
    if (state == PATH_FOUND && !SD.remove(to)) return false;
    if (!SD.rename(from, to)) return false;
    setAsideCount++;
    Serial.printf("[SD] kısa dosya kenara alındı: %s (toplam %lu).\n", to,
                  (unsigned long)setAsideCount);
    return true;
  }
  return false;
}

/*
 * Bittiği ack.log'a yazılmış dosyayı kaldırır. Elektrik herhangi bir adımda
 * kesilirse açılışta aynı koddan devam edilir. mustExist: dosya az önce
 * görülmüştü, şimdi yok görünmesi okuma hatasıdır.
 */
bool finishRetire(uint32_t segment, uint32_t code, bool mustExist) {
  char path[32];
  size_t size = 0;
  segmentPath(path, sizeof(path), segment);
  const PathState state = pathState(path, size);
  if (state == PATH_ERROR || (state == PATH_ABSENT && mustExist)) return false;
  if (state == PATH_FOUND) {
    if (code == ACK_RENAME ? !setAsideSegment(segment) : !SD.remove(path)) return false;
  }
  return removeIfPresent(BAD_PATH);
}

/*
 * Baştaki dosyayı doğrular, bittiyse kaldırıp sıradakine geçer. Dosya kayıp
 * veya beklenen boyda değilse hiçbir şeyi değiştirmeden false döner; kararı
 * yeniden bağlanma sırasında judgeHead() verir.
 */
bool settleHead() {
  char path[32];
  while (!headHeld) {
    const bool last = headSeg == tailSeg;
    if (last && tailCount == 0) {
      pendingCount = 0;
      knownTailSeg = 0;
      return true;
    }
    size_t size = 0;
    segmentPath(path, sizeof(path), headSeg);
    if (pathState(path, size) != PATH_FOUND) return false;

    uint32_t expected = QUEUE_SEGMENT_RECORDS;
    if (last) {
      expected = tailCount;
      if (size != (size_t)tailCount * QUEUE_RECORD_BYTES) return false;
    } else {
      if (size != (headShort ? headBytes : SEGMENT_BYTES)) return false;
      if (headShort && size < SEGMENT_BYTES) expected = size / QUEUE_RECORD_BYTES;
    }
    if (headIndex < expected) return true;

    const uint32_t code = headShort ? ACK_RENAME : ACK_DELETE;
    if (!appendAck(headSeg, code) || !finishRetire(headSeg, code, true)) return false;
    if (headStale) return false;  // Asıl baş, yeniden bağlanırken ack.log'dan bulunur.

    // Yazılmış bir sonraki dosya varsa artık onun varlığı beklenir. Yoksa
    // yukarıdaki satır kalır ve sıradaki numarayı da saklar.
    headSeg++;
    headIndex = 0;
    headShort = false;
    if (last) {
      tailSeg = headSeg;
      tailCount = 0;
    } else if ((headSeg < tailSeg || tailCount > 0) && !recordHead(headSeg)) {
      return false;
    }
  }
  return true;
}

/* bad.log satırı: dosya no, görülen boy, açılış sırası, satır CRC (34 bayt). */
#define BAD_LINE_BYTES 34
#define BAD_MISSING 4294967295UL

/*
 * Baştaki dosya kısa veya kayıp. Aynı durum yeterli gözlemde ve iki ayrı
 * açılışta kaydedildiyse kalıcı kabul edilir, yoksa baş bekletilir.
 */
HeadVerdict judgeHead(uint32_t observed) {
  uint32_t sightings = 0;
  uint32_t boots = 0;
  uint32_t lastBoot = 0;
  uint32_t maxBoot = 0;
  uint8_t mine = 0;
  size_t size = 0;
  const PathState state = pathState(BAD_PATH, size);
  if (state == PATH_ERROR) return HEAD_FAULT;
  if (state == PATH_FOUND) {
    File file = SD.open(BAD_PATH, FILE_READ);
    if (!file) return HEAD_FAULT;
    bool damaged = (size % BAD_LINE_BYTES) != 0 || size > 64 * BAD_LINE_BYTES;
    char line[BAD_LINE_BYTES + 1];
    for (size_t i = 0; !damaged && i < size / BAD_LINE_BYTES; i++) {
      if (file.read((uint8_t *)line, BAD_LINE_BYTES) != BAD_LINE_BYTES) {
        file.close();
        return HEAD_FAULT;
      }
      line[BAD_LINE_BYTES] = '\0';
      unsigned long segment = 0, bytes = 0, boot = 0, crc = 0;
      if (sscanf(line, "%8lu %10lu %4lu %8lX", &segment, &bytes, &boot, &crc) != 4 ||
          (uint32_t)crc != crc32Of(line, 25)) {
        damaged = true;
        break;
      }
      if (boot > maxBoot) maxBoot = (uint32_t)boot;
      if (segment != headSeg || (uint32_t)bytes != observed) continue;
      sightings++;
      if (boot != lastBoot) boots++;
      lastBoot = (uint32_t)boot;
      if (boot == badOrdinal) mine++;
    }
    file.close();
    if (damaged) {
      // Yarım satır: kanıt baştan toplanır, dosyaya dokunulmaz.
      if (!SD.remove(BAD_PATH)) return HEAD_FAULT;
      sightings = boots = lastBoot = mine = 0;
    }
  }

  if (badOrdinal == 0) badOrdinal = maxBoot + 1;
  if (mine < BAD_MIN_SIGHTINGS) {
    char line[48];
    int n = snprintf(line, sizeof(line), "%08lu %010lu %04lu ", (unsigned long)headSeg,
                     (unsigned long)observed, (unsigned long)badOrdinal);
    n += snprintf(line + n, sizeof(line) - n, "%08lX\n", (unsigned long)crc32Of(line, n));
    if (!sdAppend(BAD_PATH, line, (size_t)n)) return HEAD_FAULT;
    sightings++;
    mine++;
    if (lastBoot != badOrdinal) boots++;
  }
  badSightings = mine;
  return sightings >= BAD_MIN_SIGHTINGS && boots >= BAD_MIN_BOOTS ? HEAD_ACCEPTED : HEAD_HELD;
}

/* Kuyruk dosyalarını sayar; liste yarıda kesilirse (errno) false döner. */
bool scanQueue(uint32_t &records, size_t &firstBytes, size_t &tailBytes) {
  DIR *dir = opendir(SD_MOUNT_POINT "/saksi");
  if (dir == nullptr) return false;

  bool ok = true;
  while (true) {
    errno = 0;
    const struct dirent *entry = readdir(dir);
    if (entry == nullptr) {
      ok = errno == 0;
      break;
    }
    unsigned long segment = 0;
    if (strlen(entry->d_name) != 13 || strcmp(entry->d_name + 9, ".dat") != 0 ||
        sscanf(entry->d_name, "q%8lu", &segment) != 1 || segment == 0) {
      continue;
    }

    char path[32];
    size_t size = 0;
    segmentPath(path, sizeof(path), (uint32_t)segment);
    if (pathState(path, size) != PATH_FOUND) {
      ok = false;
      break;
    }
    if (tailSeg == 0 || segment < headSeg) {
      headSeg = (uint32_t)segment;
      firstBytes = size;
    }
    if (segment > tailSeg) {
      tailSeg = (uint32_t)segment;
      tailBytes = size;
    }
    records += size / QUEUE_RECORD_BYTES;
  }
  closedir(dir);
  return ok;
}

RebuildResult rebuildFail(const char *step) {
  sdFail(step);
  return REBUILD_FAILED;
}

/* Kuyruğun RAM'deki durumunu ack.log ve dosya listesinden kurar. */
RebuildResult rebuildQueue() {
  uint32_t ackSegment = 0;
  uint32_t ackIndex = 0;
  if (!loadAck(0, ackSegment, ackIndex)) return rebuildFail("ack.log okunamadı");
  const bool retired = ackIndex >= ACK_RENAME;
  if (retired) {
    if (!finishRetire(ackSegment, ackIndex, false)) return rebuildFail("biten dosya kaldırılamadı");
    if (ackSegment >= knownTailSeg) knownTailSeg = 0;
  }

  uint32_t records = 0;
  size_t firstBytes = 0;
  size_t tailBytes = 0;
  headSeg = 1;
  tailSeg = 0;
  tailCount = 0;
  headIndex = 0;
  headShort = false;
  headStale = false;
  if (!scanQueue(records, firstBytes, tailBytes)) return rebuildFail("kuyruk listelenemedi");

  if (knownTailSeg > 0 &&
      (tailSeg < knownTailSeg ||
       (tailSeg == knownTailSeg && tailBytes / QUEUE_RECORD_BYTES < knownTailCount))) {
    if (++tailShrinkSeen <= TAIL_SHRINK_RETRIES) return rebuildFail("son dosya eksik görünüyor");
    Serial.println("[SD] son dosya kalıcı olarak kısalmış; kalan kayıtlarla sürüyor.");
    knownTailSeg = 0;
  }
  tailShrinkSeen = 0;

  // İlk dosya ack.log'daki yerden eskiyse daha önce görünmemiş bir dosyadır;
  // önce o gönderilir. Beklenen dosya listede yoksa kayıptır.
  const bool empty = tailSeg == 0;
  const uint32_t firstSeg = headSeg;
  headStale = !empty && firstSeg < ackSegment;
  const bool missingHead =
      ackSegment > 0 && ackIndex < ACK_SKIPPED && !headStale && (empty || firstSeg > ackSegment);
  if (retired && !empty && (firstSeg == ackSegment || tailSeg == ackSegment)) {
    return rebuildFail("biten dosya yeniden göründü");
  }
  if (empty || tailSeg < ackSegment) {
    tailSeg = ackSegment + 1;  // Kullanılmış numaraya yazılmaz.
    tailBytes = 0;
  }

  // Yarım kalan son kaydı 512 bayta tamamla; CRC tutmadığı için atlanacaktır.
  const size_t torn = tailBytes % QUEUE_RECORD_BYTES;
  if (torn != 0) {
    char path[32];
    segmentPath(path, sizeof(path), tailSeg);
    const size_t missing = QUEUE_RECORD_BYTES - torn;
    memset(recordBuffer, ' ', missing);
    recordBuffer[missing - 1] = '\n';
    if (!sdAppend(path, recordBuffer, missing)) return rebuildFail("yarım kayıt onarılamadı");
    tailBytes += missing;
    records++;
    if (firstSeg == tailSeg) firstBytes = tailBytes;
  }
  tailCount = tailBytes / QUEUE_RECORD_BYTES;

  if (missingHead) {
    headSeg = ackSegment;
    firstBytes = 0;
  } else if (empty) {
    headSeg = tailSeg;
  }
  uint32_t line = 0;
  if (!loadAck(headSeg, line, headIndex)) return rebuildFail("ack.log okunamadı");
  if (headIndex >= ACK_RENAME) {
    return finishRetire(headSeg, headIndex, true) ? REBUILD_AGAIN
                                                  : rebuildFail("biten dosya kaldırılamadı");
  }
  if (headIndex >= ACK_SKIPPED) headIndex -= ACK_SKIPPED;
  const uint32_t present = firstBytes / QUEUE_RECORD_BYTES;
  const uint32_t finished = headIndex < present ? headIndex : present;
  pendingCount = records - finished;

  if (headStale) {
    // Kısaysa bile bekletilmez: kalan kayıtları gönderilir, yinelenenleri
    // sunucu eler.
    headShort = firstBytes != SEGMENT_BYTES;
    headBytes = firstBytes;
  } else if (missingHead || headIndex > present ||
             (headSeg < tailSeg && firstBytes != SEGMENT_BYTES)) {
    Serial.printf("[SD] baştaki dosya %lu %s görünüyor (%lu bayt).\n", (unsigned long)headSeg,
                  missingHead ? "kayıp" : "kısa", (unsigned long)firstBytes);
    const HeadVerdict verdict = judgeHead(missingHead ? BAD_MISSING : (uint32_t)firstBytes);
    if (verdict == HEAD_FAULT) return rebuildFail("bad.log işlenemedi");
    if (headSeg == tailSeg) {
      // Şüpheli dosyaya ekleme yapılmaz; yeni örnekler sıradaki dosyaya gider.
      tailSeg++;
      tailCount = 0;
    }
    if (verdict == HEAD_HELD) {
      if (!headHeld) heldSince = millis();
      headHeld = true;
      return REBUILD_DONE;
    }
    if (missingHead) {
      setAsideCount++;
      Serial.printf("[SD] dosya %lu kalıcı olarak kayıp; atlandı (toplam %lu).\n",
                    (unsigned long)headSeg, (unsigned long)setAsideCount);
      if (!appendAck(headSeg, ACK_SKIPPED + headIndex)) return rebuildFail("ack yazılamadı");
      headHeld = false;
      return REBUILD_AGAIN;
    }
    headShort = true;
    headBytes = firstBytes;
  } else if (!removeIfPresent(BAD_PATH)) {
    return rebuildFail("bad.log silinemedi");
  }
  headHeld = false;

  const bool recorded = headSeg == ackSegment && ackIndex < ACK_SKIPPED;
  if (!empty && !headStale && !recorded && !appendAck(headSeg, headIndex)) {
    return rebuildFail("ack yazılamadı");
  }
  return settleHead() ? REBUILD_DONE : rebuildFail("baştaki dosya doğrulanamadı");
}

bool settleKnownRejection();

/* Kartı bağlar ve kuyruğun durumunu dosyalardan yeniden kurar. */
bool mountQueue() {
  lastSdCheck = millis();
  sdReady = false;
  triesLoaded = false;  // Bütçe yalnızca karttaki haliyle kullanılır.
  // Kart düzelene kadar aralık büyür; başarılı bir yazma başa döndürür.
  sdRetryMs = sdRetryMs * 2 > SD_RETRY_MAX_MS ? SD_RETRY_MAX_MS : sdRetryMs * 2;
  SD.end();
  if (!SD.begin(PIN_SD_CS, SPI, SD_SPI_HZ, SD_MOUNT_POINT)) {
    Serial.println("[SD] kart bulunamadı veya okunamadı.");
    return false;
  }
  sdSeen = true;

  if (!SD.exists(QUEUE_DIR) && !SD.mkdir(QUEUE_DIR)) return sdFail("klasör açılamadı");

  RebuildResult result = rebuildQueue();
  if (result == REBUILD_AGAIN) result = rebuildQueue();
  if (result == REBUILD_FAILED) return false;
  if (result == REBUILD_AGAIN) return sdFail("kuyruk kurulamadı");
  if (!headHeld && !settleKnownRejection()) return false;

  sdReady = true;
  Serial.printf("[SD] hazır, bekleyen örnek: %lu%s\n", (unsigned long)pendingCount,
                headHeld ? " (baştaki dosya şüpheli, gönderim bekletiliyor)" : "");
  return true;
}

bool enqueueSample(const String &body) {
  const size_t length = body.length();
  if (length > QUEUE_RECORD_BYTES - 10) {
    Serial.println("[SD] örnek kayıt boyutuna sığmıyor.");
    return false;
  }
  if (pendingCount >= QUEUE_MAX_RECORDS) {
    Serial.println("[SD] kuyruk dolu; eskiler korunuyor, yeni örnek saklanamadı.");
    return false;
  }

  // Kayıt: 8 hane CRC, boşluk, JSON, boşluk dolgusu, satır sonu.
  memset(recordBuffer, ' ', QUEUE_RECORD_BYTES);
  memcpy(recordBuffer + 9, body.c_str(), length);
  recordBuffer[QUEUE_RECORD_BYTES - 1] = '\n';
  char crcText[9];
  snprintf(crcText, sizeof(crcText), "%08lX",
           (unsigned long)crc32Of(recordBuffer + 9, QUEUE_RECORD_BYTES - 9));
  memcpy(recordBuffer, crcText, 8);

  const bool wasEmpty = headSeg == tailSeg && tailCount == 0;
  if (tailCount >= QUEUE_SEGMENT_RECORDS) {
    tailSeg++;
    tailCount = 0;
  }

  char path[32];
  size_t size = 0;
  segmentPath(path, sizeof(path), tailSeg);
  if (pathState(path, size) == PATH_ERROR || size != (size_t)tailCount * QUEUE_RECORD_BYTES) {
    return sdFail("son dosyanın boyu beklenenden farklı");
  }
  if (!sdAppend(path, recordBuffer, QUEUE_RECORD_BYTES)) return sdFail("örnek yazılamadı");
  tailCount++;
  pendingCount++;
  knownTailSeg = tailSeg;
  knownTailCount = tailCount;
  // Kaybolursa fark edilsin diye yeni kuyruğun ilk dosyası da kayda geçer.
  if (wasEmpty && !recordHead(headSeg)) return sdFail("ack yazılamadı");
  sdRetryMs = SD_RETRY_MIN_MS;
  return true;
}

/* Baştaki kaydı recordBuffer'a okur. valid=false ise kayıt bozuktur. */
bool readHead(bool &valid) {
  char path[32];
  segmentPath(path, sizeof(path), headSeg);
  File file = SD.open(path, FILE_READ);
  if (!file) return false;
  const bool ok = file.seek(headIndex * QUEUE_RECORD_BYTES) &&
                  file.read((uint8_t *)recordBuffer, QUEUE_RECORD_BYTES) == QUEUE_RECORD_BYTES;
  file.close();
  if (!ok) return false;

  recordBuffer[QUEUE_RECORD_BYTES] = '\0';
  unsigned long crc = 0;
  valid = sscanf(recordBuffer, "%8lX", &crc) == 1 &&
          (uint32_t)crc == crc32Of(recordBuffer + 9, QUEUE_RECORD_BYTES - 9);
  headCrc = (uint32_t)crc;
  return true;
}

/* Baştaki kaydı bitmiş sayar. */
bool ackHead() {
  headIndex++;
  if (pendingCount > 0) pendingCount--;
  stalledCycles = 0;
  if (!appendAck(headSeg, headIndex)) return sdFail("ack yazılamadı");
  if (!settleHead()) return sdFail("baştaki dosya doğrulanamadı");
  if (pendingCount == 0 && (headSeg < tailSeg || tailCount > 0)) {
    // Açılıştaki listede bir dosya görünmemiş; yeniden bağlanınca sayılır.
    return sdFail("bekleyen sayısı dosyalarla uyuşmuyor");
  }
  // Satırlar kaydın CRC'siyle eşleştiği için kalan bir try.log zararsızdır.
  if (triesCount > 0) {
    triesCount = 0;
    triesLoaded = false;
    if (!removeIfPresent(TRIES_PATH)) return sdFail("try.log silinemedi");
  }
  sdRetryMs = SD_RETRY_MIN_MS;
  return true;
}

bool isPermanentRejection(int status) {
  return status == 400 || status == 413 || status == 422;
}

/* Reddedilen örnek silinmez; incelenmek üzere ayrı dosyaya yazılır. */
bool storeRejected(int status, const String &body) {
  size_t size = 0;
  if (pathState(REJECTED_PATH, size) == PATH_ERROR) return sdFail("red.txt okunamadı");
  if (size >= REJECTED_MAX_BYTES) {
    if (!removeIfPresent(REJECTED_OLD_PATH)) return sdFail("red.old silinemedi");
    if (!SD.rename(REJECTED_PATH, REJECTED_OLD_PATH)) return sdFail("red.txt taşınamadı");
  }

  String line = String(status);
  line += ' ';
  line += body;
  line += '\n';
  if (!sdAppend(REJECTED_PATH, line.c_str(), line.length())) return sdFail("red.txt yazılamadı");
  Serial.printf("[SD] HTTP %d: örnek red.txt dosyasına ayrıldı.\n", status);
  return true;
}

/* try.log satırı: kayıt CRC, deneme, saniye, HTTP kodu, satır CRC (37 bayt). */
#define TRIES_LINE_BYTES 37

bool writeTries() {
  char line[48];
  int n = snprintf(line, sizeof(line), "%08lX %05lu %08lu %03d ", (unsigned long)triesCrc,
                   (unsigned long)triesCount, (unsigned long)triesSeconds, triesStatus);
  n += snprintf(line + n, sizeof(line) - n, "%08lX\n", (unsigned long)crc32Of(line, n));
  return sdAppend(TRIES_PATH, line, (size_t)n);
}

/* Baştaki kaydın bütçesini karttan okur; aynı kayıt için bir kez çalışır. */
bool loadTries() {
  if (triesLoaded && triesCrc == headCrc) return true;
  triesLoaded = false;
  triesCrc = headCrc;
  triesCount = 0;
  triesSeconds = 0;
  triesStatus = 0;
  triesTimed = false;
  failurePending = false;

  size_t size = 0;
  const PathState state = pathState(TRIES_PATH, size);
  if (state == PATH_ERROR) return false;
  if (state == PATH_FOUND) {
    File file = SD.open(TRIES_PATH, FILE_READ);
    if (!file) return false;
    bool damaged = (size % TRIES_LINE_BYTES) != 0;
    char line[TRIES_LINE_BYTES + 1];
    for (size_t i = 0; i < size / TRIES_LINE_BYTES; i++) {
      if (file.read((uint8_t *)line, TRIES_LINE_BYTES) != TRIES_LINE_BYTES) {
        file.close();
        return false;
      }
      line[TRIES_LINE_BYTES] = '\0';
      unsigned long record = 0, count = 0, seconds = 0, crc = 0;
      int status = 0;
      if (sscanf(line, "%8lX %5lu %8lu %3d %8lX", &record, &count, &seconds, &status, &crc) != 5 ||
          (uint32_t)crc != crc32Of(line, 28)) {
        damaged = true;
        break;
      }
      if ((uint32_t)record != triesCrc) continue;
      triesCount = (uint32_t)count;
      triesSeconds = (uint32_t)seconds;
      triesStatus = status;
    }
    file.close();
    if (damaged) {
      if (!SD.remove(TRIES_PATH)) return false;
      if (triesCount > 0 && !writeTries()) return false;
    }
  }
  triesLoaded = true;
  return true;
}

/*
 * Bir örnek 2xx aldı. Baştaki kayıt kısa süre önce hata aldıysa sorun genel
 * bir kesinti değil o kayıttır; deneme bütçesine işlenir.
 */
void noteAccepted() {
  const uint32_t now = millis();
  // Kabul edilen örnekler arasında uzun boşluk varsa o süre kanıt sayılmaz.
  if (!acceptedOnce || (now - lastAcceptedAt) > POISON_EVIDENCE_MS) triesTimed = false;
  acceptedOnce = true;
  lastAcceptedAt = now;
  if (!failurePending) return;
  failurePending = false;
  if (!sdReady || !triesLoaded || (now - failureAt) > POISON_EVIDENCE_MS) return;

  if (triesTimed) triesSeconds += (failureAt - triesLastAt) / 1000;
  triesTimed = true;
  triesLastAt = failureAt;
  if (triesCount < POISON_VERDICT - 1) triesCount++;
  Serial.printf("[SD] baştaki örnek HTTP %d alıyor: %lu deneme, %lu sn.\n", triesStatus,
                (unsigned long)triesCount, (unsigned long)triesSeconds);
  if (!writeTries()) {
    triesLoaded = false;  // Yazılamayan sayım geçersizdir, karttan yeniden okunur.
    sdFail("try.log yazılamadı");
  }
}

/* Dışlanan bir hata veya kopma: iki hata arasındaki süre kanıt sayılmaz. */
void breakEvidence() {
  triesTimed = false;
  failurePending = false;
}

bool triesExhausted() {
  return triesCount == POISON_VERDICT ||
         (triesCount >= POISON_MIN_ATTEMPTS && triesSeconds >= POISON_MIN_SECONDS);
}

/* recordBuffer'daki reddedilmiş baş kaydı red.txt'ye taşır; POST yapmaz. */
bool moveHeadToRejected() {
  String body = String(recordBuffer + 9);
  body.trim();
  if (!storeRejected(rejectedStatus, body)) return false;
  rejectedStatus = 0;
  return ackHead();
}

/*
 * red.txt daha önce yazılamadıysa kart yeniden bağlanırken bir daha denenir.
 * Yazılana kadar kart arızalı sayılır.
 */
bool settleKnownRejection() {
  if (rejectedStatus == 0 || pendingCount == 0) return true;
  bool valid = false;
  if (!readHead(valid)) return sdFail("kuyruk okunamadı");
  if (!valid || headCrc != rejectedCrc) return true;
  return moveHeadToRejected();
}

bool backoffActive(const Backoff &backoff) {
  return backoff.delayMs > 0 && (millis() - backoff.startedAt) < backoff.delayMs;
}

void backoffFail(Backoff &backoff, int status) {
  const uint32_t minimum =
      (status == 401 || status == 429) ? BACKOFF_SLOW_MIN_MS : BACKOFF_MIN_MS;
  uint32_t next = backoff.delayMs * 2;
  if (next < minimum) next = minimum;
  if (next > BACKOFF_MAX_MS) next = BACKOFF_MAX_MS;
  backoff.delayMs = next;
  backoff.startedAt = millis();
}

/* Gönderilemeyen canlı örneği karta yazar; yazılamıyorsa sayar ve loglar. */
void keepUnsentSample(const Sample &sample) {
  if (!sample.hasTime) {
    // Saatsiz örnek sonradan gönderilirse sunucu ona varış zamanını yazardı.
    noClockCount++;
    Serial.printf("[SD] saat yok, örnek saklanmadı (toplam %lu).\n",
                  (unsigned long)noClockCount);
    return;
  }
  bool stored = sdReady && enqueueSample(buildPayload(sample, false));
  // Geçici kart hatasında ilk yeniden bağlanma beklemeden yapılır; olası çift
  // kaydı sunucu sampleId ile eler.
  if (!stored && !sdReady && sdSeen && sdRetryMs == SD_RETRY_MIN_MS && mountQueue()) {
    stored = enqueueSample(buildPayload(sample, false));
  }
  if (stored) {
    Serial.printf("[SD] örnek saklandı, bekleyen: %lu\n", (unsigned long)pendingCount);
    return;
  }
  lostCount++;
  Serial.printf("[SD] örnek saklanamadı (toplam %lu).\n", (unsigned long)lostCount);
}

/* Kuyruğun başı şu anda gönderilebilir mi? Yeni örneğin saatine bağlı değildir. */
bool replayAllowed() {
  return sdReady && !headHeld && pendingCount > 0 && WiFi.status() == WL_CONNECTED &&
         (millis() - bootedAt) >= REPLAY_BOOT_HOLDOFF_MS && !backoffActive(backlogBackoff) &&
         rateAllows(BACKLOG_RATE_RESERVE);
}

/*
 * En eski kaydı tek denemeyle gönderir. Kayıt kuyruktan çıktıysa (2xx veya
 * red.txt) true döner.
 */
bool sendHead(uint16_t timeoutMs, uint8_t handshakeSeconds) {
  if (!replayAllowed()) return false;

  bool valid = false;
  if (!readHead(valid)) return sdFail("kuyruk okunamadı");
  if (!valid) {
    if (suspectSeg != headSeg || suspectIndex != headIndex) {
      suspectSeg = headSeg;
      suspectIndex = headIndex;
      return sdFail("kaydın CRC'si tutmuyor");
    }
    Serial.println("[SD] bozuk (yarım kalmış) kayıt atlandı.");
    suspectSeg = 0;
    return ackHead();
  }
  if (!loadTries()) return sdFail("try.log okunamadı");
  if (triesExhausted()) {
    rejectedStatus = triesStatus;
    rejectedCrc = headCrc;
    return moveHeadToRejected();
  }

  String body = String(recordBuffer + 9);
  body.trim();
  Serial.printf("[SD] bekleyen %lu örnekten en eskisi gönderiliyor.\n",
                (unsigned long)pendingCount);
  const int status = postPayload(body, 1, timeoutMs, handshakeSeconds);

  if (isSuccess(status)) {
    backlogBackoff.delayMs = 0;
    failurePending = false;
    noteAccepted();
    return ackHead();
  }
  if (isPermanentRejection(status)) {
    // Karar önce karta yazılır; yeniden başlatmada da tekrar POST edilmez.
    backlogBackoff.delayMs = 0;
    rejectedStatus = status;
    rejectedCrc = headCrc;
    triesStatus = status;
    triesCount = POISON_VERDICT;
    if (!writeTries()) return sdFail("try.log yazılamadı");
    return moveHeadToRejected();
  }
  if (status == POST_RATE_LIMITED) return false;

  backoffFail(backlogBackoff, status);
  if (status > 0) stalledCycles = 0;  // Sunucuya ulaşıldı; engel bağlantı hızı değil.
  if (status > 0 && status != 401 && status != 429 && acceptedOnce &&
      (millis() - lastAcceptedAt) <= POISON_EVIDENCE_MS) {
    failurePending = true;
    failureAt = millis();
    triesStatus = status;
  } else {
    breakEvidence();
  }
  Serial.printf("[SD] örnek kuyrukta kaldı, %lu sn beklenecek.\n",
                (unsigned long)(backlogBackoff.delayMs / 1000));
  return false;
}

/*
 * Kuyruk ilerleyemiyorsa bu döngüyü kuyruğa ayırır: yeni örnek sona eklenir,
 * baştaki gönderilir. Bir ekleyip bir göndermek kuyruğu kısaltmayacağı için,
 * sıradaki ölçümü fazla geciktirmeyecekse ikinci kayıt da gönderilir.
 *
 * Saati olmayan örnek kuyruğa giremez: baştaki kayıttan sonra süre kalırsa
 * canlı gönderilir (false döner), kalmazsa atlanır ve sayılır.
 */
bool replayFirst(const Sample &sample) {
  if (stalledCycles <= BACKLOG_STALL_CYCLES || !replayAllowed()) return false;
  Serial.println("[SD] kuyruk ilerlemiyor; bu döngü kuyruğa ayrıldı.");

  if (!sample.hasTime) {
    sendHead(HTTP_ATTEMPT_TIMEOUT_MS, HTTP_HANDSHAKE_TIMEOUT_S);
    const int32_t late = (int32_t)(millis() + lastRequestMs - nextSampleAt);
    if (late <= BACKLOG_MAX_OVERRUN_MS) return false;
    keepUnsentSample(sample);
    return true;
  }

  // Kuyruk doluysa önce baştan yer açılır.
  const bool full = pendingCount >= QUEUE_MAX_RECORDS;
  if (!full) keepUnsentSample(sample);
  const bool advanced = sendHead(HTTP_ATTEMPT_TIMEOUT_MS, HTTP_HANDSHAKE_TIMEOUT_S);
  if (full) keepUnsentSample(sample);

  const int32_t lateness = (int32_t)(millis() + lastRequestMs - nextSampleAt);
  if (advanced && lateness <= BACKLOG_MAX_OVERRUN_MS) {
    sendHead(HTTP_ATTEMPT_TIMEOUT_MS, HTTP_HANDSHAKE_TIMEOUT_S);
  }
  return true;
}

/*
 * Kalıcı bozukluk kararı ikinci bir açılış ister. Cihaz hiç kapatılmazsa
 * kuyruk sonsuza kadar beklemesin diye bir kez yeniden başlatılır; WiFi yokken
 * başlatılmaz, çünkü saat kaybolur ve örnekler saklanamazdı.
 */
void restartForEvidence() {
  if (!sdReady || !headHeld || badSightings < BAD_MIN_SIGHTINGS) return;
  if (WiFi.status() != WL_CONNECTED) return;
  const uint32_t wait = esp_reset_reason() == ESP_RST_SW ? BAD_RESTART_AGAIN_AFTER_MS
                                                         : BAD_RESTART_AFTER_MS;
  if ((millis() - heldSince) < wait) return;
  Serial.println("[SD] şüpheli dosya için cihaz yeniden başlatılıyor.");
  Serial.flush();
  ESP.restart();
}

/* Kartı düzenli denetler; arızadan sonra artan aralıklarla yeniden bağlar. */
void serviceCard() {
  uint32_t interval = sdReady ? SD_CHECK_INTERVAL_MS : sdRetryMs;
  if (sdReady && headHeld && badSightings < BAD_MIN_SIGHTINGS) interval = SD_RETRY_MIN_MS;
  if ((millis() - lastSdCheck) < interval) return;
  lastSdCheck = millis();
  if (!sdReady || headHeld) {
    mountQueue();
    restartForEvidence();
    return;
  }
  size_t size = 0;
  if (pathState(QUEUE_DIR, size) != PATH_FOUND) sdFail("karta erişilemiyor");
}

/* Canlı örnek gittikten sonra yeterli süre kaldıysa en eski kaydı gönderir. */
void serviceBacklog() {
  if (backlogQuota == 0 || pendingCount == 0) return;
  if ((int32_t)(nextSampleAt - millis()) < BACKLOG_MIN_SLACK_MS) return;
  backlogQuota--;
  sendHead(BACKLOG_TIMEOUT_MS, BACKLOG_HANDSHAKE_TIMEOUT_S);
}
#endif

void maintainWiFi() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!wasWiFiConnected) {
      wasWiFiConnected = true;
      Serial.print("[WiFi] bağlandı, IP: ");
      Serial.println(WiFi.localIP());
      configTzTime("UTC0", "pool.ntp.org", "time.google.com");
    }
    return;
  }

  if (wasWiFiConnected) {
    wasWiFiConnected = false;
#if USE_SD_CARD
    breakEvidence();
#endif
    Serial.println("[WiFi] bağlantı koptu.");
  }

  uint32_t now = millis();
  if (lastWiFiAttempt != 0 && (now - lastWiFiAttempt) < WIFI_RETRY_INTERVAL_MS) return;
  lastWiFiAttempt = now;

  Serial.println("[WiFi] yeniden bağlanmayı deniyorum...");
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void updateStatusLed() {
  if (WiFi.status() != WL_CONNECTED) {
    ledWrite(false);
    return;
  }

  if (postFailed) {
    uint32_t now = millis();
    if (now - lastLedToggle >= LED_BLINK_INTERVAL_MS) {
      lastLedToggle = now;
      ledBlinkState = !ledBlinkState;
      ledWrite(ledBlinkState);
    }
    return;
  }

  ledWrite(true);
}

void takeAndSendSample() {
  Sample sample;
  memset(&sample, 0, sizeof(sample));

  sampleCounter++;
  snprintf(sample.sampleId, sizeof(sample.sampleId), "%s-%08lX%08lX-%lu", DEVICE_ID,
           (unsigned long)bootIdHigh, (unsigned long)bootIdLow, (unsigned long)sampleCounter);

  sample.hasTime = iso8601Utc(sample.recordedAt, sizeof(sample.recordedAt));
  sample.soilTempC = readSoilTemperatureC();
  readAir(sample.airTempC, sample.airHumidity);
  sample.soilMoisture = readSoilMoisturePercent();

  for (uint8_t i = 0; i < 6; i++) {
    sample.electrodeMv[i] = readElectrodeMv(i);
  }

  logSample(sample);

  uint8_t attempts = 2;
#if USE_SD_CARD
  backlogQuota = 0;
  // Saklanabilen örnek tek kez denenir; yeniden denemeyi kuyruk üstlenir.
  const bool canBuffer = sdReady && sample.hasTime;
  const bool justBooted = (millis() - bootedAt) < REPLAY_BOOT_HOLDOFF_MS;
  if (canBuffer || justBooted) attempts = 1;
  if (!sdReady || pendingCount == 0) {
    stalledCycles = 0;
  } else if (stalledCycles < 255) {
    stalledCycles++;
  }

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[POST] WiFi yok.");
    keepUnsentSample(sample);
    return;
  }
  if (canBuffer && backoffActive(liveBackoff)) {
    // Sunucu yanıt vermiyorken beklemek ölçüm aralığını bozardı.
    keepUnsentSample(sample);
    return;
  }
  if (replayFirst(sample)) return;
#else
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[POST] WiFi yok; örnek yalnızca seri porta yazıldı.");
    return;
  }
#endif

  String body = buildPayload(sample, true);
  Serial.printf("[POST] gövde (%u bayt): %s\n", (unsigned)body.length(), body.c_str());

  const int status =
      postPayload(body, attempts, HTTP_ATTEMPT_TIMEOUT_MS, HTTP_HANDSHAKE_TIMEOUT_S);

  if (status == POST_RATE_LIMITED) {
#if USE_SD_CARD
    keepUnsentSample(sample);
#else
    lostCount++;
    Serial.printf("[POST] örnek atlandı (toplam %lu).\n", (unsigned long)lostCount);
#endif
    return;
  }

  if (isSuccess(status)) {
    postFailed = false;
#if USE_SD_CARD
    liveBackoff.delayMs = 0;
    noteAccepted();
    backlogQuota = BACKLOG_MAX_PER_CYCLE;
#endif
    Serial.println("[POST] tamam.");
  } else {
    postFailed = true;
#if USE_SD_CARD
    if (isPermanentRejection(status)) {
      liveBackoff.delayMs = 0;
      if (!sdReady || !storeRejected(status, buildPayload(sample, false))) lostCount++;
    } else {
      backoffFail(liveBackoff, status);
      breakEvidence();
      keepUnsentSample(sample);
    }
#endif
    Serial.println("[POST] başarısız; LED yanıp sönecek, sonraki örnekte yeniden denenecek.");
  }
}

/* ======================= 6) SETUP / LOOP =============================== */
void setup() {
  Serial.begin(115200);
  delay(100);

  pinMode(PIN_LED, OUTPUT);
  ledWrite(false);

  Serial.println();
  Serial.println("Saksı Takip ESP32 firmware");
  Serial.printf("DEVICE_ID=%s, örnek aralığı=%d ms, ADS1115=%d\n", DEVICE_ID,
                SAMPLE_INTERVAL_MS, USE_ADS1115);

  /* DS18B20: dönüşümü beklemeden çalış. */
  sensors.begin();
  sensors.setResolution(DS18B20_RESOLUTION);
  sensors.setWaitForConversion(false);
  sensors.requestTemperatures();
  Serial.printf("[DS18B20] bulunan sensör: %u\n", sensors.getDeviceCount());

  dht.begin();

  analogReadResolution(12);

#if SOIL_MOISTURE_AVAILABLE
  analogSetPinAttenuation(PIN_SOIL_MOISTURE, ADC_11db);
  Serial.println("[NEM] Kapasitif sensör GPIO 34 (ADC1) üzerinde.");
#else
  for (uint8_t i = 0; i < 6; i++) {
    analogSetPinAttenuation(ELECTRODE_PINS[i], ADC_11db);
  }
  Serial.println("[NEM] USE_ADS1115=0: toprak nemi okunamaz, elektrotlar ADC1 pinlerinde.");
#endif

#if USE_ADS1115
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  Wire.setClock(100000);

  ads1Ready = ads1.begin(ADS1115_ADDR_1);
  if (ads1Ready) {
    ads1.setGain(GAIN_ONE);  // ±4.096 V, 0.125 mV/LSB
    ads1.setDataRate(RATE_ADS1115_128SPS);
    Serial.println("[ADS1115] #1 (0x48) hazır: saksı 1-4.");
  } else {
    Serial.println("[ADS1115] #1 (0x48) bulunamadı!");
  }

  ads2Ready = ads2.begin(ADS1115_ADDR_2);
  if (ads2Ready) {
    ads2.setGain(GAIN_ONE);
    ads2.setDataRate(RATE_ADS1115_128SPS);
    Serial.println("[ADS1115] #2 (0x49) hazır: saksı 5-6.");
  } else {
    Serial.println("[ADS1115] #2 (0x49) bulunamadı!");
  }
#endif

#if USE_SD_CARD
  bootedAt = millis();
  SPI.begin(PIN_SD_SCK, PIN_SD_MISO, PIN_SD_MOSI, PIN_SD_CS);
  mountQueue();
#endif

#if USE_TANK_SENSOR
  pinMode(PIN_TANK_LEVEL, TANK_PIN_MODE);
  Serial.printf("[DEPO] seviye anahtarı GPIO %d üzerinde.\n", PIN_TANK_LEVEL);
#endif

  WiFi.mode(WIFI_STA);
  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  // esp_random() ancak radyo açıkken gerçek rastgele sayı üretir. Tekrarlanan
  // bir kimlik, yeni örneklerin sunucuda yinelenen sayılmasına yol açardı.
  bootIdHigh = esp_random();
  bootIdLow = esp_random();
  Serial.printf("[BOOT] bootId=%08lX%08lX\n", (unsigned long)bootIdHigh,
                (unsigned long)bootIdLow);

  Serial.print("[WiFi] bağlanıyorum");
  uint32_t wifiStartedAt = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - wifiStartedAt) < WIFI_SETUP_TIMEOUT_MS) {
    delay(250);
    Serial.print('.');
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    wasWiFiConnected = true;
    Serial.print("[WiFi] bağlandı, IP: ");
    Serial.println(WiFi.localIP());
    // UTC0, configTime(0, 0, ...) karşılığıdır; sunucu yine de kendi zamanını atar.
    configTzTime("UTC0", "pool.ntp.org", "time.google.com");
  } else {
    Serial.println("[WiFi] bağlanamadı; loop içinde yeniden denenecek.");
  }

  // İlk örneği hemen değil, DS18B20 dönüşümü ve DHT22 açılışı tamamlanınca al.
  nextSampleAt = millis() + 1000;
  Serial.println("[HAZIR] Ölçüm döngüsü başlıyor.");
}

void loop() {
  maintainWiFi();
  updateStatusLed();
#if USE_TANK_SENSOR
  updateTankSensor();
#endif

  uint32_t now = millis();
  if ((int32_t)(now - nextSampleAt) >= 0) {
    nextSampleAt += SAMPLE_INTERVAL_MS;
    takeAndSendSample();
    // HTTP gecikmesi aralığı kaçırdıysa örnekleri üst üste göndermemek için sıfırla.
    // Kısa gecikmede (SAMPLE_CATCH_UP_MS) ritim korunur, ölçüm atlanmaz.
    if ((int32_t)(millis() - nextSampleAt) > SAMPLE_CATCH_UP_MS) {
      nextSampleAt = millis() + SAMPLE_INTERVAL_MS;
    }
  }

#if USE_SD_CARD
  serviceCard();
  serviceBacklog();
#endif

  delay(10);
}

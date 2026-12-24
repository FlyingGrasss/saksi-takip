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
 * Her örnek 512 baytlık (bir SD sektörü) sabit bir kayıttır. Bir dosya en
 * fazla 16384 kayıt (8 MB, 5 s aralıkla yaklaşık 22 saat) tutar.
 */
#define RECORD_BYTES 512
#define FILE_MAX_RECORDS 16384
#define SD_MOUNT_POINT "/sd"
#define SD_RESERVE_BYTES (16ULL * 1024ULL * 1024ULL)  // altında yeni örnek yazılmaz
#define SD_CHECK_INTERVAL_MS 60000
#define SD_RETRY_MS 30000
#define UNSAVED_REJECTS_MAX 256
#define FILE_TRIES 3                 // sonra sıradaki dosyaya geçilir
#define SURVEY_INTERVAL_MS 3600000UL  // bütün dosyalara yeniden bakma aralığı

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

/* Sunucu canlı örnekleri kabul ederken bu kadar kez hata alan kayıt geçilir. */
#define RECORD_MAX_FAILURES 10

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
#include <vector>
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

/* Bu açılışta bir dosyada biten kayıt sayısı ve karta yazılmış hâli. */
struct FileProgress {
  uint32_t file;
  uint32_t count;
  uint32_t saved;
};

struct RejectedRecord {
  uint32_t file;
  uint32_t index;
  int status;
};

static const char QUEUE_DIR[] = "/kuyruk";
static const char REJECTED_PATH[] = "/kuyruk/red.log";

bool sdReady = false;      // kart bağlı ve son işlem başarılı
bool sdSeen = false;       // kart bu açılışta en az bir kez bağlandı
bool cardFull = false;
bool writesFailing = false;  // kart okunuyor olabilir ama son yazma başarısız
uint32_t writeFailedAt = 0;
std::vector<FileProgress> progressList;
std::vector<RejectedRecord> unsavedRejects;  // red.log'a henüz yazılamayanlar
uint32_t lastSdCheck = 0;
uint32_t bootedAt = 0;
char recordBuffer[RECORD_BYTES + 1];

uint32_t firstFile = 0;    // kartta görülen en küçük ve en büyük dosya numarası
uint32_t lastFile = 0;
uint32_t writeFile = 0;    // bu açılışta yazılan dosya; 0: sıradaki örnek yenisini açar
uint32_t writeCount = 0;

uint32_t sendFile = 0;     // gönderilen dosya, sıradaki kaydı ve bilinen kayıt sayısı
uint32_t sendIndex = 0;
uint32_t sendCount = 0;
uint32_t pendingCount = 0;

/* Tarama: her dosyada kaç kaydın beklediğine bakar, döngü başına bir dosya. */
bool surveyDue = true;
uint32_t surveyedAt = 0;
uint32_t surveyFile = 0;   // 0: tarama yapılmıyor
uint32_t surveyHead = 0;   // bitmemiş en eski dosya
uint32_t surveyPending = 0;

uint32_t troubleFile = 0;  // art arda okunamayan dosya ve deneme sayısı
uint8_t troubleCount = 0;

uint8_t crcFailures = 0;   // baştaki kaydın CRC'si kaç kez tutmadı
uint8_t headFailures = 0;  // baştaki kaydın sayılan sunucu hataları
int headStatus = 0;
bool headFailed = false;   // hata, sıradaki canlı gönderimle doğrulanacak
bool lastLiveOk = false;

uint32_t passedCount = 0;   // red.log'a yazılıp geçilen kayıt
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
  if (sdReady && !cardFull && !writesFailing) return "true";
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
 * /kuyruk/dNNNNNNN.dat : 512 baytlık kayıtlar (CRC32 + JSON + boşluk + \n)
 * /kuyruk/pNNNNNNN.log : aynı numaralı dosyada kaç kaydın bittiği
 * /kuyruk/red.log      : sunucunun almadığı veya CRC'si bozuk kayıtların yeri
 *
 * Tek kural: bu dosyalara yalnızca ekleme yapılır; hiçbiri silinmez, adı
 * değişmez, kısaltılmaz. Her açılışta ve her yazma hatasından sonra yeni bir
 * numara açıldığı için yarım kalmış bir dosyaya kayıt eklenmez.
 *
 * Okunamayan, kaybolan veya kısa görünen dosya hiçbir zaman "bitti" diye
 * işaretlenmez. Şimdilik geçilir; açılışta ve saatte bir yapılan tarama bütün
 * dosyalara yeniden bakar ve bitmemiş en eskisinden sürer. İlerleme kaydı
 * kaybolursa kayıtlar yeniden gider, sunucu aynı sampleId'yi yok sayar.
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

/* kind: 'd' veri, 'p' ilerleme. Adlar 8.3 biçiminde, dizinde tek girdi tutar. */
void filePath(char *out, size_t outSize, char kind, uint32_t file) {
  snprintf(out, outSize, "%s/%c%07lu.%s", QUEUE_DIR, kind, (unsigned long)file,
           kind == 'd' ? "dat" : "log");
}

/* Kart, yeniden bağlanana kadar kullanılmaz. */
bool sdFail(const char *step) {
  sdReady = false;
  lastSdCheck = millis();
  Serial.printf("[SD] hata: %s. Kart yeniden bağlanacak.\n", step);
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

#define PROGRESS_BYTES 24

/* İlerleme satırı ekler: dosya, biten kayıt sayısı, CRC. */
bool appendProgress(uint32_t file, uint32_t count) {
  char path[32];
  char line[2 * PROGRESS_BYTES + 1];
  size_t size = 0;
  filePath(path, sizeof(path), 'p', file);
  if (pathState(path, size) == PATH_ERROR) return false;

  // Yarım kalmış bir satır varsa önce onu tamamlayıp hizayı korur.
  const size_t fill = (PROGRESS_BYTES - size % PROGRESS_BYTES) % PROGRESS_BYTES;
  memset(line, '\n', fill);
  char *entry = line + fill;
  snprintf(entry, PROGRESS_BYTES + 1, "%08lu %05lu ", (unsigned long)file, (unsigned long)count);
  snprintf(entry + 15, PROGRESS_BYTES - 14, "%08lX\n", (unsigned long)crc32Of(entry, 14));
  return sdAppend(path, line, fill + PROGRESS_BYTES);
}

/*
 * Dosyanın son geçerli ilerleme satırını sondan başa arar. Son 64 satırda
 * geçerlisi yoksa 0 sayar: kayıtlar yeniden gider, hiçbiri atlanmaz.
 */
bool readProgress(uint32_t file, uint32_t &count) {
  char path[32];
  size_t size = 0;
  count = 0;
  filePath(path, sizeof(path), 'p', file);
  const PathState state = pathState(path, size);
  if (state != PATH_FOUND) return state == PATH_ABSENT;

  File log = SD.open(path, FILE_READ);
  if (!log) return false;
  bool ok = true;
  size_t entry = size / PROGRESS_BYTES;
  for (uint8_t i = 0; i < 64 && entry > 0; i++) {
    entry--;
    char line[PROGRESS_BYTES + 1] = "";
    ok = log.seek(entry * PROGRESS_BYTES) &&
         log.read((uint8_t *)line, PROGRESS_BYTES) == PROGRESS_BYTES;
    if (!ok) break;
    unsigned long number = 0, done = 0, crc = 0;
    if (sscanf(line, "%8lu %5lu %8lX", &number, &done, &crc) == 3 && number == file &&
        (uint32_t)crc == crc32Of(line, 14)) {
      count = (uint32_t)done;
      break;
    }
  }
  log.close();
  return ok;
}

/* Dosyadaki kayıt ve biten kayıt sayısı. Görünmeyen dosyada kayıt 0'dır. */
bool inspectFile(uint32_t file, uint32_t &done, uint32_t &records) {
  char path[32];
  size_t size = 0;
  filePath(path, sizeof(path), 'd', file);
  if (pathState(path, size) == PATH_ERROR) return false;
  records = size / RECORD_BYTES;
  if (!readProgress(file, done)) return false;
  // Karta yazılamamış ilerleme bellektedir; konum aynı açılışta geri gitmez.
  for (const FileProgress &entry : progressList) {
    if (entry.file == file && entry.count > done) done = entry.count;
  }
  return true;
}

/* Yalnızca adları okur; dosyaları açmadığı için çok dosyada da kısa sürer. */
bool listFiles() {
  DIR *dir = opendir(SD_MOUNT_POINT "/kuyruk");
  if (dir == nullptr) return false;
  errno = 0;
  while (const struct dirent *entry = readdir(dir)) {
    char kind = 0;
    unsigned long file = 0;
    if (sscanf(entry->d_name, "%c%7lu.", &kind, &file) == 2 && file > 0 &&
        strchr("dDpP", kind) != nullptr) {
      if (firstFile == 0 || file < firstFile) firstFile = (uint32_t)file;
      if (file > lastFile) lastFile = (uint32_t)file;
    }
    errno = 0;
  }
  const bool ok = errno == 0;
  closedir(dir);
  return ok;
}

/*
 * FatFs boş alanı bellekte tuttuğu için her örnekte sorulabilir. Okunamazsa
 * değer 0 gelir; kart dolu sayılmaz, sorunu yazma denemesi gösterir.
 */
bool checkSpace() {
  const uint64_t total = SD.totalBytes();
  const uint64_t used = SD.usedBytes();
  cardFull = total > 0 && total < used + SD_RESERVE_BYTES;
  return !cardFull;
}

bool mountCard() {
  lastSdCheck = millis();
  sdReady = false;
  SD.end();
  if (!SD.begin(PIN_SD_CS, SPI, SD_SPI_HZ, SD_MOUNT_POINT)) {
    Serial.println("[SD] kart bulunamadı veya okunamadı.");
    return false;
  }
  sdSeen = true;
  if (!SD.exists(QUEUE_DIR) && !SD.mkdir(QUEUE_DIR)) return sdFail("klasör açılamadı");
  if (!listFiles()) return sdFail("klasör okunamadı");
  sdReady = true;
  if (!checkSpace()) Serial.println("[SD] kart dolmak üzere; yeni örnek yazılmayacak.");
  return true;
}

/*
 * Yazma hatası okumayı durdurmaz. Kart hemen yeniden bağlanır, çünkü FatFs
 * yazamadığı tamponu bırakmadan okumayı da reddedebilir.
 */
bool writeFailed(const char *step) {
  writesFailing = true;
  writeFailedAt = millis();
  Serial.printf("[SD] yazma hatası: %s.\n", step);
  mountCard();
  return false;
}

/* Kartta hiç görülmemiş bir numarayla yeni veri dosyası açar. */
bool startWriteFile() {
  char path[32];
  size_t size = 0;
  PathState data = PATH_FOUND;
  PathState progress = PATH_FOUND;
  while (data != PATH_ABSENT || progress != PATH_ABSENT) {
    lastFile++;
    filePath(path, sizeof(path), 'd', lastFile);
    data = pathState(path, size);
    filePath(path, sizeof(path), 'p', lastFile);
    progress = pathState(path, size);
    if (data == PATH_ERROR || progress == PATH_ERROR) {
      lastFile--;
      return false;
    }
  }
  // Veri dosyası sonradan kaybolsa da numarası bu satırla bilinir.
  if (!appendProgress(lastFile, 0)) {
    lastFile--;  // Dosya yine de oluştuysa sonraki deneme bu numarayı atlar.
    return false;
  }
  if (firstFile == 0) firstFile = lastFile;
  writeFile = lastFile;
  writeCount = 0;
  return true;
}

bool storeSample(const String &body) {
  const size_t length = body.length();
  if (length > RECORD_BYTES - 10) return false;
  if (!sdReady && (!sdSeen || !mountCard())) return false;
  if (!checkSpace()) return false;
  if ((writeFile == 0 || writeCount >= FILE_MAX_RECORDS) && !startWriteFile()) {
    writeFile = 0;
    return writeFailed("yeni dosya açılamadı");
  }

  // Kayıt: 8 hane CRC, boşluk, JSON, boşluk dolgusu, satır sonu.
  memset(recordBuffer, ' ', RECORD_BYTES);
  memcpy(recordBuffer + 9, body.c_str(), length);
  recordBuffer[RECORD_BYTES - 1] = '\n';
  char crcText[9];
  snprintf(crcText, sizeof(crcText), "%08lX",
           (unsigned long)crc32Of(recordBuffer + 9, RECORD_BYTES - 9));
  memcpy(recordBuffer, crcText, 8);

  char path[32];
  size_t size = 0;
  filePath(path, sizeof(path), 'd', writeFile);
  if (pathState(path, size) == PATH_ERROR || size != (size_t)writeCount * RECORD_BYTES ||
      !sdAppend(path, recordBuffer, RECORD_BYTES)) {
    writeFile = 0;  // Durumu belirsiz dosyaya bir daha yazılmaz.
    return writeFailed("örnek yazılamadı");
  }
  writeCount++;
  pendingCount++;
  if (sendFile == writeFile) sendCount = writeCount;
  return true;
}

/*
 * Dosya sonraki taramaya kadar bırakılır, ona artık yazılmaz da. Konum 0'a
 * alınır: yanlışlıkla sürse bile kayıt atlanmaz, yalnızca yeniden gönderilir.
 */
void leaveFile(uint32_t file) {
  if (file == writeFile) writeFile = 0;
  if (file == sendFile) sendIndex = sendCount = 0;
}

/* Kart hatasında dosyayı birkaç kez denetir; hak bitince false döner. */
bool tryAgain(uint32_t file) {
  if (file != troubleFile) troubleCount = 0;
  troubleFile = file;
  if (++troubleCount < FILE_TRIES) return true;
  troubleFile = 0;
  Serial.printf("[SD] dosya %lu şimdilik geçildi; sonraki taramada yeniden bakılacak.\n",
                (unsigned long)file);
  leaveFile(file);
  return false;
}

void startSurvey() {
  if (!listFiles()) {
    sdFail("klasör okunamadı");
    return;
  }
  surveyDue = false;
  surveyedAt = millis();
  surveyFile = firstFile;
  surveyHead = 0;
  surveyPending = 0;
}

void stepSurvey() {
  uint32_t done = 0;
  uint32_t records = 0;
  if (!inspectFile(surveyFile, done, records)) {
    if (tryAgain(surveyFile)) {
      sdFail("dosya okunamadı");
      return;
    }
  } else if (records > done) {
    surveyPending += records - done;
    if (surveyHead == 0) surveyHead = surveyFile;
  }
  if (surveyFile++ < lastFile) return;

  surveyFile = 0;
  pendingCount = surveyPending;
  sendFile = (surveyHead > 0 ? surveyHead : lastFile) - 1;  // openNextFile() açar.
  sendIndex = sendCount = 0;
  Serial.printf("[SD] tarama bitti, bekleyen örnek: %lu\n", (unsigned long)pendingCount);
}

void openNextFile() {
  uint32_t done = 0;
  uint32_t records = 0;
  if (!inspectFile(sendFile + 1, done, records)) {
    if (tryAgain(sendFile + 1)) {
      sdFail("dosya okunamadı");
      return;
    }
    done = records = 0;
  }
  sendFile++;
  sendIndex = done;
  sendCount = records;
  crcFailures = 0;
  headFailures = 0;
  headFailed = false;
}

bool recordWaiting() {
  return sdReady && surveyFile == 0 && sendIndex < sendCount;
}

/* Sıradaki kaydı recordBuffer'a okur. valid=false ise CRC tutmuyordur. */
bool readRecord(bool &valid) {
  char path[32];
  filePath(path, sizeof(path), 'd', sendFile);
  File file = SD.open(path, FILE_READ);
  if (!file) return false;
  const bool ok = file.seek(sendIndex * RECORD_BYTES) &&
                  file.read((uint8_t *)recordBuffer, RECORD_BYTES) == RECORD_BYTES;
  file.close();
  if (!ok) return false;

  recordBuffer[RECORD_BYTES] = '\0';
  unsigned long crc = 0;
  valid = sscanf(recordBuffer, "%8lX", &crc) == 1 &&
          (uint32_t)crc == crc32Of(recordBuffer + 9, RECORD_BYTES - 9);
  return true;
}

/*
 * Bellekteki ilerlemeyi karta yazar. Önce red.log yazılır: o yazılamadıkça
 * ilerleme de yazılmaz, böylece geçilen kayıt yeniden başlatmada kaybolmaz.
 * Yazma hatasından sonra dakikada bir denenir.
 */
void saveProgress() {
  if (!sdReady || (writesFailing && (millis() - writeFailedAt) < SD_CHECK_INTERVAL_MS)) return;
  while (!unsavedRejects.empty()) {
    const RejectedRecord &reject = unsavedRejects.front();
    char line[48];
    const int n = snprintf(line, sizeof(line), "\n%03d d%07lu.dat %05lu\n", reject.status,
                           (unsigned long)reject.file, (unsigned long)reject.index);
    if (!sdAppend(REJECTED_PATH, line, (size_t)n)) {
      writeFailed("red.log yazılamadı");
      return;
    }
    unsavedRejects.erase(unsavedRejects.begin());
  }
  for (FileProgress &entry : progressList) {
    if (entry.saved == entry.count) continue;
    if (!appendProgress(entry.file, entry.count)) {
      writeFailed("ilerleme yazılamadı");
      return;
    }
    entry.saved = entry.count;
  }
  // Yazılacak ilerleme olmasa da kartın düzeldiği gerçek bir yazmayla anlaşılır.
  if (writesFailing && writeFile == 0 && !cardFull && !startWriteFile()) {
    writeFailed("yeni dosya açılamadı");
    return;
  }
  writesFailing = false;
}

/* Sıradaki kayıt bitti. İlerleme karta yazılamazsa bellekten sürer. */
bool finishRecord() {
  sendIndex++;
  if (pendingCount > 0) pendingCount--;
  crcFailures = 0;
  headFailures = 0;
  headFailed = false;
  stalledCycles = 0;
  troubleFile = 0;
  backlogBackoff.delayMs = 0;
  if (progressList.empty() || progressList.back().file != sendFile) {
    // Dosyaya geri dönüldüyse eski girdisi sona taşınır.
    for (size_t i = 0; i < progressList.size(); i++) {
      if (progressList[i].file == sendFile) progressList.erase(progressList.begin() + i--);
    }
    progressList.push_back({sendFile, 0, 0});
  }
  progressList.back().count = sendIndex;
  saveProgress();
  return true;
}

/* Okuma hatası: kart yeniden bağlanıp denenir, olmazsa dosya şimdilik geçilir. */
bool recordTrouble(const char *step) {
  return tryAgain(sendFile) ? sdFail(step) : false;
}

/* Kaydın yerini red.log'a yazar ve geçer; kaydın kendisi kartta kalır. */
bool passOverRecord(int status) {
  if (unsavedRejects.size() >= UNSAVED_REJECTS_MAX) {
    leaveFile(sendFile);  // Bellek sınırı: dosya sonraki taramaya kalır.
    return false;
  }
  unsavedRejects.push_back({sendFile, sendIndex, status});
  passedCount++;
  Serial.printf("[SD] kayıt geçildi (kod %03d, dosya %lu, sıra %lu, toplam %lu).\n", status,
                (unsigned long)sendFile, (unsigned long)sendIndex, (unsigned long)passedCount);
  return finishRecord();
}

bool isPermanentRejection(int status) {
  return status == 400 || status == 413 || status == 422;
}

/*
 * Baştaki kaydın hatası, ancak hemen önceki ve sonraki canlı örnek kabul
 * edildiyse sayılır; genel kesintide hiçbir kayıt geçilmez.
 */
void noteLive(bool accepted) {
  if (accepted && headFailed) headFailures++;
  headFailed = false;
  lastLiveOk = accepted;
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

/* Kart hatasında bir kez daha denenir; olası çift kaydı sunucu eler. */
bool storeUnsentSample(const Sample &sample) {
  const String body = buildPayload(sample, false);
  const bool wasReady = sdReady;
  if (!storeSample(body) && !(wasReady && !cardFull && storeSample(body))) return false;
  Serial.printf("[SD] örnek saklandı, bekleyen: %lu\n", (unsigned long)pendingCount);
  return true;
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
  if (storeUnsentSample(sample)) return;
  lostCount++;
  Serial.printf("[SD] örnek saklanamadı%s (toplam %lu).\n", cardFull ? ", kart dolu" : "",
                (unsigned long)lostCount);
}

/* Kuyruğun başı şu anda gönderilebilir mi? Yeni örneğin saatine bağlı değildir. */
bool replayAllowed() {
  return recordWaiting() && WiFi.status() == WL_CONNECTED &&
         (millis() - bootedAt) >= REPLAY_BOOT_HOLDOFF_MS && !backoffActive(backlogBackoff) &&
         rateAllows(BACKLOG_RATE_RESERVE);
}

/* En eski kaydı tek denemeyle gönderir. Kayıt bittiyse true döner. */
bool sendOldest(uint16_t timeoutMs, uint8_t handshakeSeconds) {
  if (!replayAllowed()) return false;

  bool valid = false;
  if (!readRecord(valid)) return recordTrouble("kayıt okunamadı");
  if (!valid) {
    // Geçici okuma hatası olabilir; aynı sonuç tekrarlanırsa kayıt geçilir.
    if (++crcFailures < FILE_TRIES) return sdFail("kaydın CRC'si tutmuyor");
    return passOverRecord(0);
  }
  if (headFailures >= RECORD_MAX_FAILURES) return passOverRecord(headStatus);

  String body = String(recordBuffer + 9);
  body.trim();
  Serial.printf("[SD] bekleyen %lu örnekten en eskisi gönderiliyor.\n",
                (unsigned long)pendingCount);
  const int status = postPayload(body, 1, timeoutMs, handshakeSeconds);

  if (isSuccess(status)) return finishRecord();
  if (isPermanentRejection(status)) return passOverRecord(status);
  if (status == POST_RATE_LIMITED) return false;

  backoffFail(backlogBackoff, status);
  if (status > 0) {
    stalledCycles = 0;  // Sunucuya ulaşıldı; engel bağlantı hızı değil.
    if (status != 401 && status != 429) {
      headFailed = lastLiveOk;
      headStatus = status;
    }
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
 * Saati olmayan veya karta yazılamadığı için saklanamayan örnek: baştaki kayıttan sonra süre kalırsa
 * canlı gönderilir (false döner), kalmazsa atlanır ve sayılır.
 */
bool replayFirst(const Sample &sample) {
  if (stalledCycles <= BACKLOG_STALL_CYCLES || !replayAllowed()) return false;
  Serial.println("[SD] kuyruk ilerlemiyor; bu döngü kuyruğa ayrıldı.");

  if (!sample.hasTime || cardFull || writesFailing) {
    sendOldest(HTTP_ATTEMPT_TIMEOUT_MS, HTTP_HANDSHAKE_TIMEOUT_S);
    const int32_t late = (int32_t)(millis() + lastRequestMs - nextSampleAt);
    if (late <= BACKLOG_MAX_OVERRUN_MS) return false;
    keepUnsentSample(sample);
    return true;
  }

  if (!storeUnsentSample(sample)) return false;  // Kart yazmıyor: örnek canlı gönderilir.
  const bool advanced = sendOldest(HTTP_ATTEMPT_TIMEOUT_MS, HTTP_HANDSHAKE_TIMEOUT_S);
  const int32_t lateness = (int32_t)(millis() + lastRequestMs - nextSampleAt);
  if (advanced && lateness <= BACKLOG_MAX_OVERRUN_MS) {
    sendOldest(HTTP_ATTEMPT_TIMEOUT_MS, HTTP_HANDSHAKE_TIMEOUT_S);
  }
  return true;
}

/* Döngü başına en fazla bir kart işi: bağlama, tarama adımı veya dosya açma. */
void serviceCard() {
  const uint32_t idle = millis() - lastSdCheck;
  if (!sdReady) {
    if (idle >= SD_RETRY_MS) mountCard();
    return;
  }
  if (idle >= SD_CHECK_INTERVAL_MS) {
    size_t size = 0;
    lastSdCheck = millis();
    if (pathState(QUEUE_DIR, size) != PATH_FOUND) {
      sdFail("karta erişilemiyor");
      return;
    }
  }
  if (writesFailing) saveProgress();
  if (!sdReady) return;
  if (surveyFile > 0) {
    stepSurvey();
  } else if (surveyDue || (millis() - surveyedAt) >= SURVEY_INTERVAL_MS) {
    startSurvey();
  } else if (!recordWaiting() && sendFile < lastFile) {
    openNextFile();
  }
}

/* Canlı örnek gittikten sonra yeterli süre kaldıysa en eski kaydı gönderir. */
void serviceBacklog() {
  if (backlogQuota == 0 || !recordWaiting()) return;
  if ((int32_t)(nextSampleAt - millis()) < BACKLOG_MIN_SLACK_MS) return;
  backlogQuota--;
  sendOldest(BACKLOG_TIMEOUT_MS, BACKLOG_HANDSHAKE_TIMEOUT_S);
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
  const bool canBuffer = sdReady && !cardFull && !writesFailing && sample.hasTime;
  const bool justBooted = (millis() - bootedAt) < REPLAY_BOOT_HOLDOFF_MS;
  if (canBuffer || justBooted) attempts = 1;
  if (!recordWaiting()) {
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
    noteLive(true);
    backlogQuota = BACKLOG_MAX_PER_CYCLE;
#endif
    Serial.println("[POST] tamam.");
  } else {
    postFailed = true;
#if USE_SD_CARD
    noteLive(false);
    if (isPermanentRejection(status)) {
      liveBackoff.delayMs = 0;  // Kuyrukta bir daha denenir, yine ret alırsa geçilir.
    } else {
      backoffFail(liveBackoff, status);
    }
    keepUnsentSample(sample);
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
  mountCard();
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

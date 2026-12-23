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

#if USE_SD_CARD
/*
 * Kuyruk: her örnek 512 baytlık (bir SD sektörü) sabit bir kayıttır.
 * 120960 kayıt = 5 s aralıkla 7 gün, yaklaşık 62 MB.
 */
#define QUEUE_RECORD_BYTES 512
#define QUEUE_SEGMENT_RECORDS 512
#define QUEUE_MAX_RECORDS 120960UL
#define REJECTED_MAX_BYTES (4UL * 1024UL * 1024UL)
#define SD_CHECK_INTERVAL_MS 60000

/*
 * Sunucu sınırı dakikada 30 istektir. Canlı örnekler 12 istek kullanır;
 * kuyruk, son 60 saniyedeki toplam istek 24'e ulaşınca bekler.
 */
#define HTTP_RATE_CEILING 24
#define HTTP_RATE_WINDOW_MS 60000
#define BACKLOG_MAX_PER_CYCLE 1
#define BACKLOG_MIN_SLACK_MS 2000
#define BACKLOG_TIMEOUT_MS 2500
#define BACKLOG_HANDSHAKE_TIMEOUT_S 2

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
static const char REJECTED_PATH[] = "/saksi/red.txt";
static const char REJECTED_OLD_PATH[] = "/saksi/red.old";

bool sdReady = false;      // kart bağlı ve son işlem başarılı
bool sdSeen = false;       // kart bu açılışta en az bir kez bağlandı
uint32_t lastSdCheck = 0;

/* Kuyruk headSeg..tailSeg dosyalarından oluşur; headSeg > tailSeg ise boştur. */
uint32_t headSeg = 1;
uint32_t tailSeg = 0;
uint32_t headIndex = 0;    // baştaki dosyada gönderilmiş kayıt sayısı
uint32_t tailCount = 0;    // sondaki dosyada bulunan kayıt sayısı
uint32_t pendingCount = 0;
char recordBuffer[QUEUE_RECORD_BYTES + 1];

uint32_t noClockCount = 0;  // saat olmadığı için saklanamayan örnek
uint32_t lostCount = 0;     // kart yok/dolu olduğu için saklanamayan örnek

uint32_t requestTimes[HTTP_RATE_CEILING];
uint32_t requestTotal = 0;
Backoff liveBackoff = {0, 0};
Backoff backlogBackoff = {0, 0};
uint8_t backlogQuota = 0;
#endif

#if USE_TANK_SENSOR
int tankRawLevel = -1;
int tankStableLevel = -1;  // -1: henüz kararlı okuma yok
uint32_t tankChangedAt = 0;
uint8_t tankPolls = 0;
#endif

uint32_t bootId = 0;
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
  if (sdReady) return "true";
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
  pending = pendingCount;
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

/*
 * Son denemenin HTTP kodunu döndürür; ağ hatasında 0 veya negatiftir.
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
#if USE_SD_CARD
      requestTimes[requestTotal % HTTP_RATE_CEILING] = requestStarted;
      requestTotal++;
#endif
      status = http.POST(body);
      String response = status > 0 ? http.getString() : http.errorToString(status);
      http.end();

      Serial.printf("[POST] deneme %u: HTTP %d (%lu ms) %s\n", attempt, status,
                    (unsigned long)(millis() - requestStarted),
                    response.substring(0, 160).c_str());

      if (isSuccess(status)) return status;
    }

    if (attempt < maxAttempts) delay(HTTP_RETRY_DELAY_MS);
  }

  return status;
}

#if USE_SD_CARD
/* ----------------------- SD kart kuyruğu --------------------------------
 * /saksi/qNNNNNNNN.dat : 512 baytlık kayıtlar (CRC32 + JSON + boşluk + \n)
 * /saksi/ack.log       : baştaki dosyada kaç kaydın bittiği (sona ekleme)
 * /saksi/red.txt       : sunucunun kalıcı olarak reddettiği örnekler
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
  Serial.printf("[SD] hata: %s. Kart daha sonra yeniden denenecek.\n", step);
  return false;
}

/* Dosya yoksa 0 döner. */
size_t sdFileSize(const char *path) {
  if (!SD.exists(path)) return 0;
  File file = SD.open(path, FILE_READ);
  if (!file) return 0;
  const size_t size = file.size();
  file.close();
  return size;
}

/* Sona ekler; kapatma hatası bildirilmediği için boyut ayrıca doğrulanır. */
bool sdAppend(const char *path, const char *data, size_t length) {
  const size_t before = sdFileSize(path);
  File file = SD.open(path, FILE_APPEND);
  if (!file) return false;
  const size_t written = file.write((const uint8_t *)data, length);
  file.close();
  return written == length && sdFileSize(path) == before + length;
}

bool writeAck() {
  char line[32];
  int n = snprintf(line, sizeof(line), "%08lu %05lu ", (unsigned long)headSeg,
                   (unsigned long)headIndex);
  n += snprintf(line + n, sizeof(line) - n, "%08lX\n", (unsigned long)crc32Of(line, 14));
  return sdAppend(ACK_PATH, line, (size_t)n);
}

/* ack.log içinden baştaki dosyaya ait son geçerli konumu okur. */
bool loadAck() {
  headIndex = 0;
  if (!SD.exists(ACK_PATH)) return true;

  File file = SD.open(ACK_PATH, FILE_READ);
  if (!file) return false;
  char line[25];
  bool damaged = (file.size() % 24) != 0;
  while (file.read((uint8_t *)line, 24) == 24) {
    line[24] = '\0';
    unsigned long segment = 0, index = 0, crc = 0;
    if (sscanf(line, "%8lu %5lu %8lX", &segment, &index, &crc) != 3 ||
        (uint32_t)crc != crc32Of(line, 14)) {
      damaged = true;
      break;  // Eksik ack yalnızca yinelenen gönderime yol açar.
    }
    if (segment == headSeg && index > headIndex) headIndex = (uint32_t)index;
  }
  file.close();

  // Eski bir dosyaya ait veya bozuk ack kalırsa ileride yanlış eşleşebilir.
  if (damaged || headIndex == 0) {
    if (!SD.remove(ACK_PATH)) return false;
    if (headIndex > 0) return writeAck();
  }
  return true;
}

/* Biten baş dosyaları siler. Sıra önemlidir: önce veri, sonra ack. */
bool dropFinishedSegments() {
  char path[32];
  while (headSeg <= tailSeg) {
    segmentPath(path, sizeof(path), headSeg);
    if (SD.exists(path)) {
      if (headIndex < sdFileSize(path) / QUEUE_RECORD_BYTES) return true;
      if (!SD.remove(path)) return false;
    }
    if (SD.exists(ACK_PATH) && !SD.remove(ACK_PATH)) return false;
    headSeg++;
    headIndex = 0;
  }
  tailCount = 0;
  pendingCount = 0;
  return true;
}

/* Kartı bağlar ve kuyruğun durumunu dosyalardan yeniden kurar. */
bool mountQueue() {
  lastSdCheck = millis();
  sdReady = false;
  SD.end();
  if (!SD.begin(PIN_SD_CS, SPI, SD_SPI_HZ)) {
    Serial.println("[SD] kart bulunamadı veya okunamadı.");
    return false;
  }
  sdSeen = true;

  if (!SD.exists(QUEUE_DIR) && !SD.mkdir(QUEUE_DIR)) return sdFail("klasör açılamadı");
  File dir = SD.open(QUEUE_DIR);
  if (!dir || !dir.isDirectory()) return sdFail("klasör okunamadı");

  uint32_t records = 0;
  headSeg = 1;
  tailSeg = 0;
  tailCount = 0;
  size_t tailBytes = 0;
  for (File file = dir.openNextFile(); file; file = dir.openNextFile()) {
    const char *name = file.name();
    const char *slash = strrchr(name, '/');
    if (slash != nullptr) name = slash + 1;

    unsigned long segment = 0;
    if (strlen(name) == 13 && sscanf(name, "q%8lu.dat", &segment) == 1 && segment > 0) {
      if (tailSeg == 0 || segment < headSeg) headSeg = (uint32_t)segment;
      if (segment > tailSeg) {
        tailSeg = (uint32_t)segment;
        tailBytes = file.size();
      }
      records += file.size() / QUEUE_RECORD_BYTES;
    }
    file.close();
  }
  dir.close();

  // Yarım kalan son kaydı 512 bayta tamamla; CRC tutmadığı için atlanacaktır.
  const size_t torn = tailBytes % QUEUE_RECORD_BYTES;
  if (torn != 0) {
    char path[32];
    segmentPath(path, sizeof(path), tailSeg);
    const size_t missing = QUEUE_RECORD_BYTES - torn;
    memset(recordBuffer, ' ', missing);
    recordBuffer[missing - 1] = '\n';
    if (!sdAppend(path, recordBuffer, missing)) return sdFail("yarım kayıt onarılamadı");
    tailBytes += missing;
    records++;
  }
  tailCount = tailBytes / QUEUE_RECORD_BYTES;

  // Veri silinip ack silinemeden elektrik kesildiyse kalan ack yeni dosyaya uymaz.
  if (headSeg > tailSeg && SD.exists(ACK_PATH) && !SD.remove(ACK_PATH)) {
    return sdFail("eski ack.log silinemedi");
  }
  if (!loadAck()) return sdFail("ack.log okunamadı");
  pendingCount = records > headIndex ? records - headIndex : 0;
  if (!dropFinishedSegments()) return sdFail("biten dosya silinemedi");

  sdReady = true;
  Serial.printf("[SD] hazır, bekleyen örnek: %lu\n", (unsigned long)pendingCount);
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

  if (headSeg > tailSeg) {
    tailSeg = headSeg;
    headIndex = 0;
    tailCount = 0;
  } else if (tailCount >= QUEUE_SEGMENT_RECORDS) {
    tailSeg++;
    tailCount = 0;
  }

  char path[32];
  segmentPath(path, sizeof(path), tailSeg);
  if (!sdAppend(path, recordBuffer, QUEUE_RECORD_BYTES)) return sdFail("örnek yazılamadı");
  tailCount++;
  pendingCount++;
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
  return true;
}

/* Baştaki kaydı bitmiş sayar. */
bool ackHead() {
  headIndex++;
  if (pendingCount > 0) pendingCount--;
  if (!writeAck()) return sdFail("ack yazılamadı");
  if (!dropFinishedSegments()) return sdFail("biten dosya silinemedi");
  return true;
}

bool isPermanentRejection(int status) {
  return status == 400 || status == 413 || status == 422;
}

/* Reddedilen örnek silinmez; incelenmek üzere ayrı dosyaya yazılır. */
bool storeRejected(int status, const String &body) {
  if (sdFileSize(REJECTED_PATH) >= REJECTED_MAX_BYTES) {
    if (SD.exists(REJECTED_OLD_PATH) && !SD.remove(REJECTED_OLD_PATH)) {
      return sdFail("red.old silinemedi");
    }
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
  if (sdReady && enqueueSample(buildPayload(sample, false))) {
    Serial.printf("[SD] örnek saklandı, bekleyen: %lu\n", (unsigned long)pendingCount);
    return;
  }
  lostCount++;
  Serial.printf("[SD] örnek saklanamadı (toplam %lu).\n", (unsigned long)lostCount);
}

/* Son 60 saniyedeki istek sayısı tavana ulaştıysa false döner. */
bool rateAllowsBacklog() {
  if (requestTotal < HTTP_RATE_CEILING) return true;
  return (millis() - requestTimes[requestTotal % HTTP_RATE_CEILING]) >= HTTP_RATE_WINDOW_MS;
}

/*
 * Canlı örnek başarıyla gittikten sonra, sıradaki ölçüme yeterli süre varsa
 * en eski kaydı tek denemeyle gönderir.
 */
void serviceBacklog() {
  const int32_t slack = (int32_t)(nextSampleAt - millis());
  if (slack < BACKLOG_MIN_SLACK_MS) return;

  if ((millis() - lastSdCheck) >= SD_CHECK_INTERVAL_MS) {
    lastSdCheck = millis();
    if (!sdReady) {
      mountQueue();
      return;
    }
    if (!SD.exists(QUEUE_DIR)) {
      sdFail("karta erişilemiyor");
      return;
    }
  }

  if (!sdReady || pendingCount == 0 || backlogQuota == 0) return;
  if (WiFi.status() != WL_CONNECTED || backoffActive(backlogBackoff) || !rateAllowsBacklog()) {
    return;
  }
  backlogQuota--;

  bool valid = false;
  if (!readHead(valid) || (!valid && !readHead(valid))) {
    sdFail("kuyruk okunamadı");
    return;
  }
  if (!valid) {
    Serial.println("[SD] bozuk (yarım kalmış) kayıt atlandı.");
    ackHead();
    return;
  }

  String body = String(recordBuffer + 9);
  body.trim();
  Serial.printf("[SD] bekleyen %lu örnekten en eskisi gönderiliyor.\n",
                (unsigned long)pendingCount);
  const int status = postPayload(body, 1, BACKLOG_TIMEOUT_MS, BACKLOG_HANDSHAKE_TIMEOUT_S);

  if (isSuccess(status)) {
    backlogBackoff.delayMs = 0;
    ackHead();
  } else if (isPermanentRejection(status)) {
    backlogBackoff.delayMs = 0;
    if (storeRejected(status, body)) ackHead();
  } else {
    backoffFail(backlogBackoff, status);
    Serial.printf("[SD] örnek kuyrukta kaldı, %lu sn beklenecek.\n",
                  (unsigned long)(backlogBackoff.delayMs / 1000));
  }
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
  snprintf(sample.sampleId, sizeof(sample.sampleId), "%s-%08lX-%lu", DEVICE_ID,
           (unsigned long)bootId, (unsigned long)sampleCounter);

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
  if (canBuffer) attempts = 1;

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

  if (isSuccess(status)) {
    postFailed = false;
#if USE_SD_CARD
    liveBackoff.delayMs = 0;
    backlogQuota = BACKLOG_MAX_PER_CYCLE;
#endif
    Serial.println("[POST] tamam.");
  } else {
    postFailed = true;
#if USE_SD_CARD
    if (isPermanentRejection(status)) {
      if (!sdReady || !storeRejected(status, buildPayload(sample, false))) lostCount++;
    } else {
      backoffFail(liveBackoff, status);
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
  SPI.begin(PIN_SD_SCK, PIN_SD_MISO, PIN_SD_MOSI, PIN_SD_CS);
  mountQueue();
#endif

#if USE_TANK_SENSOR
  pinMode(PIN_TANK_LEVEL, TANK_PIN_MODE);
  Serial.printf("[DEPO] seviye anahtarı GPIO %d üzerinde.\n", PIN_TANK_LEVEL);
#endif

  bootId = esp_random();
  Serial.printf("[BOOT] bootId=%08lX\n", (unsigned long)bootId);

  WiFi.mode(WIFI_STA);
  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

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
    if ((int32_t)(millis() - nextSampleAt) > 0) {
      nextSampleAt = millis() + SAMPLE_INTERVAL_MS;
    }
  }

#if USE_SD_CARD
  serviceBacklog();
#endif

  delay(10);
}

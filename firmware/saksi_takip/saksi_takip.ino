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

/* ======================= 3) KÜTÜPHANELER ================================ */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <time.h>
#include <esp_system.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <DHT.h>
#if USE_ADS1115
#include <Wire.h>
#include <Adafruit_ADS1X15.h>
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

String buildPayload(const Sample &sample) {
  String body;
  body.reserve(420);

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
  body += F("]}");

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

bool postPayload(const String &body) {
  if (WiFi.status() != WL_CONNECTED) return false;

  const uint32_t startedAt = millis();

  for (uint8_t attempt = 1; attempt <= 2; attempt++) {
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("[POST] WiFi bağlantısı yok.");
      return false;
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
    client.setHandshakeTimeout(5);  // saniye

    HTTPClient http;
    http.setReuse(false);
    http.setConnectTimeout(HTTP_ATTEMPT_TIMEOUT_MS);
    http.setTimeout(HTTP_ATTEMPT_TIMEOUT_MS);

    if (!http.begin(client, API_URL)) {
      Serial.println("[POST] API_URL başlatılamadı.");
    } else {
      http.addHeader("Content-Type", "application/json");
      http.addHeader("x-device-token", INGEST_TOKEN);

      const uint32_t requestStarted = millis();
      int status = http.POST(body);
      String response = status > 0 ? http.getString() : http.errorToString(status);
      http.end();

      Serial.printf("[POST] deneme %u: HTTP %d (%lu ms) %s\n", attempt, status,
                    (unsigned long)(millis() - requestStarted),
                    response.substring(0, 160).c_str());

      if (status >= 200 && status < 300) return true;
    }

    if (attempt == 1) delay(HTTP_RETRY_DELAY_MS);
  }

  return false;
}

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

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[POST] WiFi yok; örnek yalnızca seri porta yazıldı.");
    return;
  }

  String body = buildPayload(sample);
  Serial.printf("[POST] gövde (%u bayt): %s\n", (unsigned)body.length(), body.c_str());

  if (postPayload(body)) {
    postFailed = false;
    Serial.println("[POST] tamam.");
  } else {
    postFailed = true;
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

  uint32_t now = millis();
  if ((int32_t)(now - nextSampleAt) >= 0) {
    nextSampleAt += SAMPLE_INTERVAL_MS;
    takeAndSendSample();
    // HTTP gecikmesi aralığı kaçırdıysa örnekleri üst üste göndermemek için sıfırla.
    if ((int32_t)(millis() - nextSampleAt) > 0) {
      nextSampleAt = millis() + SAMPLE_INTERVAL_MS;
    }
  }

  delay(10);
}

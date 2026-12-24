# Saksı Takip — ESP32 firmware

Bu klasör, altı saksıdaki bakır/çinko elektrot çiftlerini, toprak sıcaklığını,
toprak nemini ve hava sıcaklığı/nemini ölçüp uygulamaya gönderen ESP32
firmware'ini içerir. Ölçümler 5 saniyede bir `POST /api/ingest` adresine
gönderilir.

- `saksi_takip/saksi_takip.ino` — firmware
- `saksi_takip/secrets.example.h` — WiFi ve token örneği
- `saksi_takip/.gitignore` — gerçek `secrets.h` dosyasını korur

> **Önce sunucu, sonra firmware.** Bu sürüm gövdeye `status` alanını ekler.
> Bu alanı tanımayan eski sunucu, bilinmeyen alan yüzünden her örneği
> `HTTP 400` ile reddeder ve ölçüm kaydedilmez. Sunucunun `status` destekli
> sürümü yayına alınmadan bu firmware'i karta **yüklemeyin**.

> **Pompa:** Bu firmware pompayı çalıştırmaz ve zamanlamaz. Pompa yalnızca
> kendi fiziksel düğmesiyle başlar. Sunucu yanıtının gövdesi yalnızca seri
> porta yazılır, komut olarak yorumlanmaz.

## 1. Malzeme listesi

| Adet | Malzeme | Not |
| --- | --- | --- |
| 1 | ESP32 geliştirme kartı (ESP32 DevKit / Dev Module) | 5 V USB adaptörle 7/24 çalışacak |
| 1 | 5 V USB adaptör + kablo | En az 1 A; kaliteli adaptör önerilir |
| 1 | DS18B20 su geçirmez toprak sıcaklık sensörü | OneWire, 3 telli |
| 1 | 4.7 kΩ direnç | DS18B20 data hattı pull-up |
| 1 | DHT22 (AM2302) sıcaklık/nem sensörü | 3 veya 4 pinli modül olabilir |
| 1 | 10 kΩ direnç | DHT22 data pull-up (modülde varsa gerekmez) |
| 1 | Kapasitif toprak nemi sensörü | Analog çıkışlı; dirençli tip değil |
| 2 | Adafruit ADS1115 16-bit ADC modülü | Biri 0x48, diğeri 0x49 adresinde |
| 6 | Bakır + çinko elektrot çifti | Her saksıya bir çift |
| 1 | Deneysel devre tahtası / lehimli kart | I2C ve ortak toprak bağlantıları |
| 1 | microSD kart modülü (SPI) + FAT32 kart | İsteğe bağlı; `USE_SD_CARD 1` |
| 1 | Şamandıralı su seviye anahtarı | İsteğe bağlı; kuru kontak, `USE_TANK_SENSOR 1` |
| — | Jumper kablo, 3.3 V ve GND dağıtımı | Kısa kablolar gürültüyü azaltır |

> Altı elektrotun yanında toprak nemi de analog okunacaksa **ADS1115
> kullanılması zorunludur**. ESP32'nin WiFi ile birlikte kullanılabilen ADC1
> pinleri altı elektrota ancak yeter; yedinci analog kanal kalmaz. Bu yüzden
> varsayılan derleme ADS1115 kullanır.

## 2. Kablo bağlantıları

Tüm sensörler **3.3 V** ile beslenir. ESP32 kartı USB'den 5 V alır, kendi
regülatöründen 3.3 V üretir. **Bütün GND'ler ortak olmalıdır**; ADS1115,
sensörler ve ESP32 aynı GND hattına bağlanmazsa ölçümler saçmalar.

### 2.1 Varsayılan kurulum (`USE_ADS1115 1`)

| Bileşen | Bileşen pini | ESP32 pini | Görev / not |
| --- | --- | --- | --- |
| DS18B20 | Kırmızı (VDD) | 3.3 V | 3.3 V besleme |
| DS18B20 | Siyah (GND) | GND | Ortak toprak |
| DS18B20 | Sarı (DATA) | GPIO 4 | 4.7 kΩ ile 3.3 V'a pull-up |
| DS18B20 | — | — | Data–3.3 V arası 4.7 kΩ direnç |
| DHT22 | VDD / + | 3.3 V | 3.3 V (5 V kullanmayın) |
| DHT22 | GND / − | GND | Ortak toprak |
| DHT22 | DATA / OUT | GPIO 27 | 10 kΩ ile 3.3 V'a pull-up |
| DHT22 | NC | — | Boş bırakılır |
| Kapasitif nem sensörü | VCC | 3.3 V | 5 V vermeyin; analog çıkış 3.3 V'u aşabilir |
| Kapasitif nem sensörü | GND | GND | Ortak toprak |
| Kapasitif nem sensörü | AOUT | GPIO 34 | ADC1, yalnızca giriş; dahili pull-up yok |
| ADS1115 #1 | VDD | 3.3 V | 3.3 V besleme |
| ADS1115 #1 | GND | GND | Ortak toprak |
| ADS1115 #1 | SDA | GPIO 21 | I2C veri |
| ADS1115 #1 | SCL | GPIO 22 | I2C saat |
| ADS1115 #1 | ADDR | GND | Adres **0x48** |
| ADS1115 #1 | A0 | 1. saksı bakır elektrot | Çinko elektrot GND'ye |
| ADS1115 #1 | A1 | 2. saksı bakır elektrot | Çinko elektrot GND'ye |
| ADS1115 #1 | A2 | 3. saksı bakır elektrot | Çinko elektrot GND'ye |
| ADS1115 #1 | A3 | 4. saksı bakır elektrot | Çinko elektrot GND'ye |
| ADS1115 #2 | VDD / GND | 3.3 V / GND | #1 ile aynı hatlar |
| ADS1115 #2 | SDA / SCL | GPIO 21 / GPIO 22 | #1 ile paralel |
| ADS1115 #2 | ADDR | 3.3 V | Adres **0x49** |
| ADS1115 #2 | A0 | 5. saksı bakır elektrot | Çinko elektrot GND'ye |
| ADS1115 #2 | A1 | 6. saksı bakır elektrot | Çinko elektrot GND'ye |
| Durum LED'i | — | GPIO 2 | Kart üzerindeki LED; ek LED gerekmez |

**Elektrot polaritesi:** Her çiftte **bakır (+)**, **çinko (−)** elektrottur.
Bakır elektrot ilgili ADS1115 girişine, çinko elektrot ortak GND'ye gider.
Ters bağlarsanız okuma 0 mV civarında kalır. Elektrotlar birbirine
değmemeli, aynı derinlikte ve yaklaşık aynı aralıkta olmalıdır.

**I2C pull-up:** Çoğu ADS1115 modülünde SDA/SCL için 10 kΩ pull-up vardır.
İki modül paralel bağlandığında bu dirençler yaklaşık 5 kΩ olur ve sorun
çıkarmaz. Modüllerde pull-up yoksa SDA ve SCL'den 3.3 V'a **4.7 kΩ** iki
direnç ekleyin. Zaten varsa ikinci bir takım eklemeyin.

### 2.2 Hızlı test kurulumu (`USE_ADS1115 0`)

Bu mod yalnızca kablolamayı denemek içindir; **toprak nemi okunamaz**, çünkü
altı elektrot ADC1'in altı pinini de kullanır. Kod bu durumda `soilMoisture`
alanını `null` gönderir.

| Elektrot | ESP32 ADC1 pini | JSON'daki sıra |
| --- | --- | --- |
| 1. saksı | GPIO 32 | `electrodeMv[0]` |
| 2. saksı | GPIO 33 | `electrodeMv[1]` |
| 3. saksı | GPIO 34 | `electrodeMv[2]` |
| 4. saksı | GPIO 35 | `electrodeMv[3]` |
| 5. saksı | GPIO 36 | `electrodeMv[4]` |
| 6. saksı | GPIO 39 | `electrodeMv[5]` |

GPIO 34, 35, 36 ve 39 **yalnızca giriş** pinleridir; dahili pull-up'ları
yoktur. Bu modda toprak nemi sensörünü GPIO 34'e de bağlamayın. Doğrudan ADC
okuması 12 bit ve gürültülüdür; öğretmenin istediği mV çözünürlüğü için
ADS1115'e geri dönün.

### 2.3 Neden ADS1115?

ADS1115, ±4.096 V kazanç ayarında **16 bit** çözünürlük verir: yaklaşık
**0.125 mV/LSB**. ESP32'nin dahili ADC'si 12 bittir; 3.3 V aralıkta ham
çözünürlük yaklaşık 0.8 mV'dir ve WiFi açıkken gürültü bunu daha da kötüleştirir.
Bakır/çinko elektrotların ürettiği gerilimler yüzlerce mV mertebesinde olsa da
saksılar arasındaki farklar ve gün içi değişimler onlarca mV'dir; 0.125 mV
çözünürlük bu değişimi anlamlı gösterir. Ayrıca ADS1115, ESP32'nin ADC1
pinlerini toprak nemine bırakır ve ADC2/WiFi çakışmasını tamamen ortadan
kaldırır.

Kod ADS1115'i tek uçlu (single-ended) modda, `GAIN_ONE` (±4.096 V) ile okur.
Her kanaldan **8 örnek** alınır; en küçük ve en büyük örnek atılır, kalan
**6 örneğin ortalaması** alınır. Bu "kırpılmış ortalama" tek bir sıçramanın
sonucu bozmasını engeller. Değer 0.1 mV'a yuvarlanır.

### 2.4 İsteğe bağlı parçalar

İki parça da varsayılan olarak **kapalıdır**. Parçayı taktıktan sonra
`saksi_takip.ino` içindeki ilgili değeri `1` yapıp yeniden yükleyin.

| Ayar | Varsayılan | Anlamı |
| --- | --- | --- |
| `USE_SD_CARD` | `0` | `1`: gönderilemeyen örnekler kartta saklanır |
| `USE_TANK_SENSOR` | `0` | `1`: su deposu seviye anahtarı okunur |
| `PIN_TANK_LEVEL` | `26` | Seviye anahtarının pini |
| `TANK_OK_LEVEL` | `LOW` | Depoda **yeterli su varken** okunan seviye |
| `TANK_PIN_MODE` | `INPUT_PULLUP` | Harici direnç gerekmez |
| `TANK_DEBOUNCE_MS` | `1000` | Seviye bu süre sabit kalınca kabul edilir |

| Bileşen | Bileşen pini | ESP32 pini | Not |
| --- | --- | --- | --- |
| SD modülü | VCC / GND | 3.3 V / GND | Modül yalnızca 5 V kabul ediyorsa 5 V verin; sinyaller 3.3 V kalmalı |
| SD modülü | SCK | GPIO 18 | VSPI saat |
| SD modülü | MISO | GPIO 19 | VSPI veri (karttan) |
| SD modülü | MOSI | GPIO 23 | VSPI veri (karta) |
| SD modülü | CS | GPIO 25 | 3.3 V'a 10 kΩ pull-up önerilir |
| Seviye anahtarı | 1. uç | GPIO 26 | Dahili pull-up |
| Seviye anahtarı | 2. uç | GND | Pine 5 V veya pompa gerilimi vermeyin |

**Neden bu pinler?** 18, 19 ve 23 donanımsal SPI pinleridir. Alışılmış CS pini
GPIO 5 bir açılış (strapping) pinidir; 0, 2, 12 ve 15 de öyledir. GPIO 6–11
karttaki flash belleğe, 16–17 bazı kartlarda PSRAM'e bağlıdır. 25 ve 26 bu
listelerin dışındadır ve her iki elektrot modunda da boştur.

**Anahtar yönü:** Varsayılan ayarda anahtar su varken GND'ye **kapanmalıdır**.
Böylece kopan kablo "su düşük" olarak görünür, sorun gizlenmez. Tersi çalışan
anahtarda `TANK_OK_LEVEL` değerini `HIGH` yapın; bu durumda kopan kablo "su
yeterli" gibi okunur. Firmware kopuk kabloyu su seviyesinden ayırt edemez;
anahtar takılı değilse `USE_TANK_SENSOR` değerini `0` bırakın.

## 3. Arduino IDE ile yükleme

1. **Arduino IDE 2.x** kurun.
2. **File → Preferences → Additional boards manager URLs** alanına Espressif
   adresini ekleyin:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
3. **Tools → Board → Boards Manager** içinden **esp32 by Espressif Systems**
   paketini kurun. Kod **2.0.17** ve **3.3.13** sürümleriyle, SD kart ve su
   deposu anahtarı açık ve kapalıyken derlendi. Gerçek kartta henüz
   **denenmedi**; 4.x sürümü de denenmedi.
4. **Library Manager**'dan şu kütüphaneleri kurun:
   - **OneWire** (Paul Stoffregen)
   - **DallasTemperature** (Miles Burton)
   - **DHT sensor library** (Adafruit) — istendiğinde **Adafruit Unified
     Sensor** da kurulur
   - **Adafruit ADS1X15** (Adafruit) — bağımlılığı **Adafruit BusIO**
     otomatik kurulur
   - **SD** ve **SPI** ayrıca kurulmaz; esp32 paketinin içindedir
5. `secrets.example.h` dosyasını `secrets.h` olarak kopyalayın:

   Windows PowerShell:
   ```powershell
   Copy-Item secrets.example.h secrets.h
   ```

   macOS / Linux:
   ```bash
   cp secrets.example.h secrets.h
   ```

6. `secrets.h` içine WiFi adını/şifresini, Vercel adresinizi ve
   `INGEST_TOKEN` değerini yazın. `secrets.h` `.gitignore` sayesinde depoya
   girmez.
7. `saksi_takip/saksi_takip.ino` dosyasını Arduino IDE ile açın. Klasör adı
   `.ino` adıyla aynı olmalıdır; bu yüzden dosyayı tek başına başka yere
   taşımayın.
8. **Tools** menüsünde:
   - Board: **ESP32 Dev Module**
   - Upload Speed: **115200** (sorun çıkarsa) veya 921600
   - Flash Size: varsayılan
   - Port: kartın göründüğü COM/tty portu
9. **Upload**'a basın. "Connecting..." aşamasında takılırsa **BOOT** tuşuna
   basılı tutup **EN** tuşuna bir kez basın, sonra BOOT'u bırakın.
10. **Tools → Serial Monitor**, hız **115200**. Yeni satır (NL) yeterlidir.

> `secrets.h` yoksa firmware yer tutucu değerlerle derlenir ve seri portta
> uyarı verir; bu durumda WiFi'ye bağlanamaz. Gerçek değerleri mutlaka
> `secrets.h` içine yazın.

## 4. Toprak nemi kalibrasyonu

Kapasitif sensörün ham ADC değeri toprak tipine, besleme gerilimine ve sensör
modeline göre değişir. Kod şu varsayılanlarla gelir:

```cpp
#define SOIL_DRY_RAW 2900
#define SOIL_WET_RAW 1300
```

Kuru havada ham değer yüksek, suda düşüktür. Kalibrasyon:

1. Sensörü **kuru havada**, toprağa sokmadan 5–10 dakika bekletin. Serial
   Monitor'deki `ham ADC` değerini birkaç örnek boyunca izleyin; kararlı
   değeri not edin (örneğin 2870).
2. Bir bardağa su koyun; **yalnızca sensörün uç kısmını** suya daldırın.
   Elektronik kısmı suya sokmayın. 1–2 dakika bekleyip `ham ADC` değerini
   not edin (örneğin 1240).
3. `saksi_takip.ino` içindeki `SOIL_DRY_RAW` ve `SOIL_WET_RAW` değerlerini
   ölçtüğünüz değerlerle değiştirin. Kuru değer su değerinden büyük olmalıdır.
4. Tekrar yükleyin. Yüzde şu formülle hesaplanır ve 0–100 aralığına
   sıkıştırılır:

   ```text
   nem% = (SOIL_DRY_RAW - ham) / (SOIL_DRY_RAW - SOIL_WET_RAW) × 100
   ```

5. Ölçümden sonra sensörü toprağa iyice yerleştirin; hava boşluğu kalırsa
   değer düşük çıkar. Bu yüzde **göreli** bir değerdir, toprağın hacimsel su
   içeriği değildir.

İki değer arasındaki fark 100'den küçükse kablolamayı ve beslemeyi kontrol
edin; sensör 3.3 V ile beslenmiyor olabilir.

## 5. Elektrot bantları

Firmware yalnızca mV gönderir; hangi değerin "dengeli" sayılacağına uygulama
karar verir. Uygulamadaki başlangıç bantları:

| Saksı | Beklenen bant (mV) | Renk |
| --- | --- | --- |
| 1. Saksı | 560–780 | yeşil |
| 2. Saksı | 440–660 | mavi |
| 3. Saksı | 610–830 | turuncu |
| 4. Saksı | 500–700 | pembe |
| 5. Saksı | 520–740 | turkuaz |
| 6. Saksı | 480–700 | mor |

Bu bantlar deneysel başlangıç değerleridir; toprak nemi, tuzluluk, sıcaklık,
elektrotlar arası mesafe ve bakır/çinko yüzey durumu değeri değiştirir.
Kalibrasyon için:

- Her saksıya aynı boyutta, aynı derinlikte ve aynı aralıkta elektrot koyun.
- 24–48 saat boyunca normal sulama düzeninde veri toplayın.
- Bir saksıyı sulayıp diğerlerini kuru bırakarak değişimi gözleyin.
- Kendi ölçtüğünüz alt/üst sınırlara göre bantları uygulamanın
  `src/lib/pots.ts` dosyasında güncelleyin (bu dosya firmware'e ait değildir).
- Bakır/çinko elektrotlar zamanla oksitlenir; deney boyunca aynı çiftleri
  kullanın, gerekirse temizleyin ve bunu raporda belirtin.

## 6. Seri port çıktısı

Her örnekte şuna benzer satırlar görürsünüz:

```text
[ORNEK] 2026-12-14T12:34:56Z | id=esp32-main-1A2B3C4D5E6F7081-42
        toprak=21.40 C, nem=%48.2 (ham ADC 2120) | hava=23.10 C, %51.0
        elektrot mV: 641.2, 522.8, 705.4, 498.1, 612.0, 570.3
[POST] gövde (268 bayt): {"deviceId":"esp32-main",...}
[POST] deneme 1: HTTP 200 (312 ms) {"ok":true}
[POST] tamam.
```

- `saat-yok` görünüyorsa NTP henüz senkronize olmamıştır; `recordedAt`
  `null` gider ve zamanı sunucu atar. Bu normaldir.
- `HTTP 401` → `secrets.h` içindeki `INGEST_TOKEN`, Vercel'deki ile aynı
  değil.
- `HTTP 429` → sunucu hız sınırı; örnek aralığını artırın veya Upstash
  ayarlarını kontrol edin.
- `dakikalık istek tavanı doldu` → firmware son 60 saniyede 24 istek başlattı.
  Örnek karta yazılır; kart yoksa atlanır ve sayılır.
- `HTTP 409` → `DEVICE_ID` sunucudakiyle aynı değil. `HTTP 503` → sunucu
  veritabanına ulaşamıyor. SD kart açıksa örnekler ikisinde de kartta bekler.
- `HTTP 400` → gövde doğrulanamadı; firmware'i değiştirdiyseniz JSON
  anahtarlarını kontrol edin.
- Negatif HTTP kodu / timeout → WiFi veya internet yok; kod bir kez yeniden
  dener, sonra LED yanıp söner.
- `toprak=nan` veya `-127` → DS18B20 bağlantısı, 4.7 kΩ pull-up veya 3.3 V
  besleme sorunlu.
- `elektrot mV: 0.0` → ilgili ADS1115 bulunamadı ya da elektrot ters/boşta.
  I2C adreslerini (0x48 / 0x49) ve ADDR bağlantısını kontrol edin.

## 7. Uç nokta ve token

1. Uygulamayı Vercel'e kurun (kök `README.md`).
2. Sunucuda `INGEST_TOKEN` ortam değişkenini uzun ve rastgele bir değerle
   tanımlayın:

   ```bash
   openssl rand -hex 32
   ```

   Windows'ta OpenSSL yoksa Git Bash içindeki `openssl` kullanılabilir.
3. Aynı değeri `firmware/saksi_takip/secrets.h` içindeki `INGEST_TOKEN`
   alanına yazın. İki değer **birebir** aynı olmalıdır.
4. `API_URL` şu biçimde olmalıdır:
   `https://<proje>.vercel.app/api/ingest`
5. Firmware her istekte `x-device-token: <INGEST_TOKEN>` başlığını ve
   `Content-Type: application/json` başlığını gönderir. Token'ı URL'ye
   koymayın.
6. `saksi_takip.ino` içindeki `DEVICE_ID` (varsayılan `esp32-main`), Vercel'deki
   `DEVICE_ID` ile aynı olmalıdır. Farklı bir kimlik gönderilirse sunucu
   `409 device_mismatch` döner; ölçüm kaydedilmez.

Gönderilen gövde tam olarak şu anahtarları taşır:

```json
{
  "deviceId": "esp32-main",
  "sampleId": "esp32-main-1A2B3C4D5E6F7081-42",
  "recordedAt": "2026-12-14T12:34:56Z",
  "soilTempC": 21.4,
  "soilMoisture": 48.2,
  "airTempC": 23.1,
  "airHumidity": 51.0,
  "electrodeMv": [641.2, 522.8, 705.4, 498.1, 612.0, 570.3],
  "status": {
    "wifiRssi": -61,
    "sdOk": null,
    "tankOk": null,
    "uptimeSeconds": 3600,
    "pendingSamples": 0
  }
}
```

`recordedAt` cihaz saati yoksa `null` olabilir; diğer ölçümler geçersizse
`null`, `electrodeMv` ise her zaman altı sayıdır. `sampleId` her açılışta
`esp_random()` ile üretilen 64 bitlik boot kimliği ve artan sayaçtan oluşur; sunucu
aynı `sampleId`'yi ikinci kez kaydetmez.

### 7.1 `status` alanları

| Alan | Değer | Anlamı |
| --- | --- | --- |
| `wifiRssi` | tam sayı (dBm) veya `null` | Sinyal gücü; okunamazsa `null` |
| `sdOk` | `true` / `false` / `null` | `true`: kart çalışıyor. `false`: bu açılışta çalışan kart hata verdi ve henüz yeniden bağlanamadı, karta yazılamıyor ya da kart doldu. `null`: `USE_SD_CARD 0` ya da kart hiç bulunamadı |
| `tankOk` | `true` / `false` / `null` | `true`: su yeterli. `false`: su düşük. `null`: `USE_TANK_SENSOR 0` ya da henüz kararlı okuma yok |
| `uptimeSeconds` | tam sayı | Son açılıştan beri geçen saniye |
| `pendingSamples` | tam sayı | Kartta gönderilmeyi bekleyen örnek; kart yoksa veya bağlı değilse `0`. O sırada okunamayan dosyalar sayıya girmez |

`null` "takılı değil veya okunamıyor" demektir; sağlam ya da arızalı olarak
gösterilmemelidir. Karttan sonradan gönderilen örneklerde `status` **bulunmaz**;
böylece eski bir durum güncel durumun yerine geçmez.

### 7.2 SD kart kuyruğu (`USE_SD_CARD 1`)

- **Ne saklanır:** WiFi yokken alınan ve ağ hatası, 401, 429, 5xx gibi geçici
  hatalarla gönderilemeyen örnekler. Kuyruk yeniden başlatmada korunur.
- **Tek kural:** Karttaki dosyalara yalnızca **ekleme** yapılır. Firmware
  hiçbir dosyayı silmez, kısaltmaz, yeniden adlandırmaz veya değiştirmez.
- **Gönderme:** En eskiden yeniye, özgün `recordedAt` ve `sampleId` ile. 2xx
  yanıtından sonra kaydın bittiği ayrı bir ilerleme dosyasına yazılır, kayıt
  kartta kalır. İlerleme bilgisi kaybolursa örnekler yeniden gider; sunucu aynı
  `sampleId`'yi ikinci kez kaydetmez.
- **Kalıcı ret:** 400, 413 ve 422 alan kaydın yeri `red.log` dosyasına yazılır
  ve sıradakine geçilir.
- **Sürekli hata alan tek örnek:** Aynı kayıt 409 veya 5xx gibi bir hatayı 10
  kez alırsa o da `red.log`'a yazılıp geçilir. Bir hata ancak hemen önceki ve
  sonraki canlı örnek kabul edildiyse sayılır. Genel kesinti, 401, 429 ve ağ
  hataları sayılmaz; örnek süresiz bekler.
- **Bozuk kayıt:** CRC'si üç okumada da tutmayan kayıt `000` koduyla
  `red.log`'a yazılıp geçilir.
- **Bekleme:** Hatadan sonra 10 s, 20 s, 40 s… en fazla 120 s beklenir; 401 ve
  429'da en az 60 s. Canlı gönderim beklerken örnekler doğrudan karta yazılır,
  5 saniyelik ölçüm sürer.
- **Hız:** Canlı örnekler ve yeniden denemeler dahil, aynı açılış içinde hiçbir
  60 saniyede 24'ten
  fazla istek başlatılmaz (sunucu sınırı 30). Tavana takılan canlı örnek
  kuyruğa girer. Hızlı bağlantıda bir saatlik kesinti kabaca 70 dakikada erir.
  Sayaç yeniden başlatmada sıfırlandığı için bu sınır iki açılışın toplamını
  kapsamaz; aradaki pay sunucunun 30 sınırıdır. Yine bu yüzden açılıştan sonraki ilk 60
  saniyede kuyruktan gönderim yapılmaz ve canlı örnek tek kez denenir.
- **İlerleme garantisi:** Normalde önce canlı örnek gönderilir. Kuyruk iki
  döngü ilerlemezse üçüncü döngü kuyruğa ayrılır: yeni örnek kuyruğun sonuna
  eklenir, en eski kayıt gönderilir ve zaman yeterse ikincisi de gider. Yani
  sunucuya ulaşılabildiği ve kuyruk okunabildiği sürece, ilk 60 saniye ve hata
  sonrası beklemeler dışında, en eski kayıt en geç üç döngüde bir denenir.
  İstek başına yaklaşık 3,5 saniyeye kadar kuyruk erir. Daha yavaş bağlantıda
  kayıtlar sırayla gitmeye devam eder ama kuyruk kısalmaz; istekler 5 saniyeyi
  aşarsa ölçüm aralığı da uzar.
- **Garanti saate bağlı değildir:** NTP oturmadıysa yeni örnek kuyruğa giremez.
  Kuyruğa ayrılan döngüde önce en eski kayıt, süre kalırsa ardından yeni örnek
  canlı gönderilir. İstek başına yaklaşık 3,5 saniyeden yavaş bağlantıda süre
  kalmaz; o döngünün örneği (en fazla üçte biri) atlanır ve sayılır.
- **Gecikme sınırı:** Gönderim ölçümle aynı döngüde yapılır. Kuyruğa ayrılan
  döngü sıradaki ölçümü yaklaşık 2 saniye geciktirebilir; ölçüm atlanmaz.
  Takılan bir istek daha uzun geciktirebilir ve ölçüm atlatabilir.
- **Elektrik kesintisi:** Her kayıt 512 bayttır ve CRC32 taşır. Her açılışta ve
  her yazma hatasından sonra yeni bir dosya başlar; yarım kalan bir kayıt
  sonrakileri bozmaz.
- **Kart sorunu:** Kart yeniden bağlanıp denenir. Kart çalışmazken firmware
  kartsız sürüm gibi davranır.
- **Okunan ama yazılamayan kart:** `sdOk` `false` olur, kuyruktaki kayıtlar
  gönderilmeye devam eder. İlerleme ve ret bilgisi bellekte tutulur, dakikada
  bir yeniden yazılmaya çalışılır. Yazılamadan yeniden başlarsa kayıtlar baştan
  gider; yinelenenleri sunucu eler.
- **Okunamayan, kısa veya kayıp dosya:** Hiçbir zaman "bitti" sayılmaz. Okuma
  hatasında üç denemeden sonra, kayıp veya kısa görünen dosyada ise yeniden
  denemeden sonraki taramaya bırakılır ve sonraki dosyalar gönderilir. Her açılışta
  ve saatte bir bütün dosyalara yeniden bakılır; dosya geri geldiyse kaldığı
  yerden gönderilir. Bunun için cihazın yeniden başlaması gerekmez, firmware
  kendini yeniden başlatmaz.

| Dosya (`/kuyruk` klasöründe) | İçeriği |
| --- | --- |
| `d0000001.dat`, … | Örnekler, dosya başına en çok 16.384 kayıt (8 MB) |
| `p0000001.log`, … | Aynı numaralı dosyada kaç kaydın bittiği |
| `red.log` | Geçilen kayıtlar: HTTP kodu, dosya adı, 0'dan başlayan kayıt sırası |

**Açılış süresi:** Açılışta yalnızca klasördeki adlar okunur. Dosyalara daha
sonra, döngü başına bir dosya olmak üzere bakılır; bu sırada ölçüm ve canlı
gönderim sürer. Tarama bitene kadar kuyruktan gönderim yapılmaz.
Açılışta ve saatlik taramada klasör listelenir; çok dosyalı bir kartta bu, ölçümü
kısa süre duraklatabilir.

**Kart ne kadar dayanır?** Karta yalnızca gönderilemeyen örnekler yazılır.
Bağlantı hiç olmasa bile günde yaklaşık 9 MB, yılda 3,3 GB eder; 32 GB kart
yaklaşık 9 yıl yeter. Sık yeniden başlatma biraz daha yer harcar.

**Kart dolunca:** 16 MB'tan az yer kalınca yeni örnek yazılmaz, `sdOk` `false`
olur ve saklanamayan örnekler seri portta sayılır. Canlı gönderim ve eski
kayıtların gönderimi sürer. Otomatik temizlik yoktur, kartı elle boşaltın:

1. `pendingSamples` değerinin `0` olmasını bekleyin (mümkünse).
2. Cihazın gücünü kesin, kartı çıkarıp bilgisayara takın.
3. `/kuyruk` klasörünün **tamamını** bilgisayara kopyalayın.
4. Kopyayı kontrol ettikten sonra karttaki `/kuyruk` klasörünü silin.
5. Kartı takıp gücü verin; klasör yeniden oluşur.

**Kayıtları geri almak:** Göndermeyi yeniden denemek için kopyaladığınız
klasörü, içinde `/kuyruk` olmayan bir karta geri koyun; cihaz kaldığı yerden
sürer. `p*.log` dosyalarını koymazsanız bütün kayıtlar baştan gönderilir.
Ölçümleri bilgisayarda okumak için kopyanın içinde PowerShell'de çalıştırın:

```powershell
Get-ChildItem d*.dat | ForEach-Object {
  $metin = [IO.File]::ReadAllText($_.FullName, [Text.Encoding]::ASCII)
  for ($i = 0; $i + 512 -le $metin.Length; $i += 512) {
    try { $metin.Substring($i + 9, 502).Trim() | ConvertFrom-Json }
    catch { Write-Warning "$($_.Exception.Message) (konum $i)" }
  }
} | Select-Object sampleId, recordedAt, soilTempC, soilMoisture, airTempC, airHumidity,
  @{ n = 'electrodeMv'; e = { $_.electrodeMv -join ' ' } } |
  Export-Csv olcumler.csv -NoTypeInformation -Encoding UTF8
```

Betik CRC'yi denetlemez; `red.log`'da `000` koduyla geçen kayıtlara güvenmeyin.

**Kartı yalnızca cihazın gücü kesikken takıp çıkarın.** Çalışırken çıkarmak
dosya sistemini bozabilir. Kartı FAT32 biçimlendirin ve `/kuyruk` içindeki
dosyaları elle değiştirmeyin. Eski sürümün `/saksi` klasörü kullanılmaz.

### 7.3 Sunucu denemesi (firmware'den önce)

Bu istek `status` içerir; sunucunun yeterince yeni olduğunu kanıtlar:

```bash
curl.exe -X POST "https://<proje>.vercel.app/api/ingest" \
  -H "Content-Type: application/json" \
  -H "x-device-token: <INGEST_TOKEN>" \
  -d "{\"deviceId\":\"esp32-main\",\"sampleId\":\"test-1\",\"soilTempC\":21.4,\"soilMoisture\":48.2,\"airTempC\":23.1,\"airHumidity\":51.0,\"electrodeMv\":[641.2,522.8,705.4,498.1,612.0,570.3],\"status\":{\"wifiRssi\":-61,\"sdOk\":null,\"tankOk\":null,\"uptimeSeconds\":60,\"pendingSamples\":0}}"
```

`HTTP 200` ve `"ok":true` gelmeden firmware'i yüklemeyin. `HTTP 400`
yanıtında `status` geçiyorsa sunucu eskidir. Bu deneme gerçek bir ölçüm kaydı
oluşturur ve paneldeki cihaz durumunu değiştirir.

## 8. HTTPS ve sertifika notu

Firmware `WiFiClientSecure` kullanır ve varsayılan olarak
`client.setInsecure()` çağırır. Bu, trafiğin şifrelendiği ama sunucunun
kimliğinin doğrulanmadığı anlamına gelir; araya giren bir cihaz HTTPS
bağlantısını taklit edebilir. Okul projesi için pratik bir tercihtir, üretim
için değildir.

Sertifikayı sabitlemek için:

1. Vercel'in kullandığı kök sertifikayı (örneğin Let's Encrypt **ISRG Root
   X1**) PEM biçiminde `secrets.h` içine `ROOT_CA` olarak ekleyin.
2. Kodda `client.setInsecure();` satırını kaldırıp
   `client.setCACert(ROOT_CA);` kullanın.
3. Kök sertifika değişirse bağlantı kesilir; güncellemeyi takip edin.
   Zincirdeki ara sertifikalar değişebileceği için yalnızca kök sertifikayı
   sabitleyin.

## 9. Güç ve 7/24 çalışma

- ESP32'yi 5 V USB adaptörle besleyin; sensörleri kartın **3.3 V** çıkışından
  besleyin. Sensörlerin toplam akımı düşüktür, ancak kalitesiz adaptör WiFi
  açılırken gerilim düşürüp yeniden başlatmaya yol açabilir.
- Tüm GND'ler ortak olmalı; ADS1115 ve sensörler ayrı bir toprak hattı
  kullanmamalıdır.
- 5 V'u sensör sinyal hattına veya ADS1115 analog girişine vermeyin.
- ESP32 derin uykuya girmez; 5 saniyelik döngüde çalışır. WiFi koptuğunda
  10 saniyede bir yeniden bağlanmayı dener.
- Kabloları kısa tutun, I2C hatlarını mümkünse bükülü çift yapın ve
  elektroniği nemden koruyun.
- Kart üzerindeki GPIO 2 LED'i: WiFi bağlıyken sabit yanar, POST
  başarısızsa yanıp söner. Bazı kartlarda LED ters çalışır; gerekirse
  `LED_ACTIVE_HIGH` değerini `0` yapın.

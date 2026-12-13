/*
 * Saksı Takip — gizli ayar örneği
 * ---------------------------------------------------------------------------
 * 1) Bu dosyayı aynı klasöre "secrets.h" adıyla kopyalayın.
 * 2) Aşağıdaki değerleri kendi WiFi ağınız, Vercel adresiniz ve sunucudaki
 *    INGEST_TOKEN ile doldurun.
 * 3) secrets.h .gitignore içindedir; gerçek şifre ve anahtarı asla depoya
 *    veya ödev teslimine eklemeyin.
 */

#ifndef SAKSI_TAKIP_SECRETS_H
#define SAKSI_TAKIP_SECRETS_H

// 2.4 GHz WiFi. ESP32 5 GHz ağlara bağlanamaz.
#define WIFI_SSID "wifi-adi"
#define WIFI_PASSWORD "wifi-sifresi"

// Uygulamanın canlı adresi + /api/ingest. HTTPS zorunludur.
#define API_URL "https://proje-adiniz.vercel.app/api/ingest"

// Sunucudaki INGEST_TOKEN ile birebir aynı olmalı.
// Üretmek için: openssl rand -hex 32
#define INGEST_TOKEN "buraya-64-karakterlik-rastgele-anahtar"

#endif

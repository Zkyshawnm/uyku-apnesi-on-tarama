// Gece kaydı: ham kırmızı/IR sinyalini Wi-Fi ile sunucuya gönderir.
// Bağlantı: VIN -> 3V3, GND -> GND, SDA -> D21, SCL -> D22
//
// Çekirdek 1 (loop): sensörü okur, örnekleri halka tampona yazar.
// Çekirdek 0 (uploadTask): her saniye tampondan bekleyenleri sunucuya yollar.
// Wi-Fi koparsa örnekler tamponda birikir (~5 dk), bağlantı gelince toplu gönderilir.
// secrets.h'deki ağlardan (ev, telefon hotspot'u) hangisi bulunursa ona bağlanır.
#include <Wire.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <esp_task_wdt.h>
#include <HTTPClient.h>
#include <time.h>
#include <sys/time.h>
#include "MAX30105.h"
#include "secrets.h"

const uint32_t SAMPLE_MS = 38;              // 100 Hz / 4 ortalama ≈ 26 örnek/sn
const uint32_t CAPACITY = 26 * 60 * 5;      // ~5 dakikalık tampon
const uint32_t BATCH = 260;                 // tek istekte en fazla ~10 sn
const uint32_t STATUS_EVERY_MS = 10000;
// Gönderim takılırsa: 1 dk sonra Wi-Fi'yi yeniden kur, sonra dakikada bir tekrar dene.
// Ağ kesintisinde kart YENİDEN BAŞLATILMAZ: yeniden başlatma RAM'deki tamponu siler ve 5 dk'ya kadar olan
// kesintilerde veri kaybetmeme hedefini (R2) bozar. Gerçek bir donmada aşağıdaki watchdog kartı yeniden başlatır.
const uint32_t RECONNECT_AFTER_MS = 60000;
// Bir görev bir ağ çağrısında tamamen takılırsa (seri ekran da susar) kartı bu sürede yeniden başlat
const uint32_t WATCHDOG_MS = 30000;

struct Sample {
  uint32_t ms;  // millis(); gönderirken gerçek saate çevrilir
  uint32_t red;
  uint32_t ir;
};

MAX30105 sensor;
Sample *ring;
uint32_t pushed = 0;  // şimdiye kadar okunan örnek sayısı
uint32_t sent = 0;    // sunucunun kabul ettiği örnek sayısı
uint32_t dropped = 0; // tampon dolduğu için kaybolan
SemaphoreHandle_t lock;
String deviceId;

struct KnownNet {
  const char *ssid;
  const char *password;
  const char *url;  // bu ağdayken sunucunun adresi
};
const KnownNet NETWORKS[] = {
  {WIFI_SSID, WIFI_PASSWORD, SERVER_URL},
#ifdef WIFI2_SSID
  {WIFI2_SSID, WIFI2_PASSWORD, SERVER2_URL},
#endif
#ifdef WIFI3_SSID
  {WIFI3_SSID, WIFI3_PASSWORD, SERVER3_URL},
#endif
};
const int NETWORK_COUNT = sizeof(NETWORKS) / sizeof(NETWORKS[0]);
String serverUrl;  // şu an kullanılan adres

// NTP ile eşitlenen an: epoch ms ve o andaki millis()
int64_t syncEpochMs = 0;
uint32_t syncMillis = 0;

int64_t toEpochMs(uint32_t ms) {
  return syncEpochMs + (int32_t)(ms - syncMillis);
}

// Çevredeki bilinen ağlardan en güçlüsüne bağlanır, sunucu adresini o ağa göre seçer.
bool connectKnown() {
  WiFi.disconnect();
  int found = WiFi.scanNetworks();
  int best = -1, bestRssi = -1000;
  for (int i = 0; i < found; i++) {
    for (int j = 0; j < NETWORK_COUNT; j++) {
      if (WiFi.SSID(i) == NETWORKS[j].ssid && WiFi.RSSI(i) > bestRssi) {
        best = j;
        bestRssi = WiFi.RSSI(i);
      }
    }
  }
  WiFi.scanDelete();
  if (best < 0) {
    Serial.printf("Bilinen ağ bulunamadı (%d ağ görüldü). Hotspot 2.4 GHz mi?\n", found);
    return false;
  }

  const KnownNet &net = NETWORKS[best];
  Serial.printf("Bağlanılıyor: %s (sinyal %d dBm)\n", net.ssid, bestRssi);
  WiFi.begin(net.ssid, net.password);
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) vTaskDelay(pdMS_TO_TICKS(250));
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Bağlanamadı, şifre doğru mu?");
    return false;
  }

  serverUrl = net.url;
#ifdef SERVER_MDNS
  IPAddress ip = MDNS.queryHost(SERVER_MDNS, 2000);
  if (ip != IPAddress(0, 0, 0, 0)) serverUrl = "http://" + ip.toString() + ":8003/api/samples";
#endif
  Serial.printf("Bağlandı: %s, sunucu: %s\n", WiFi.localIP().toString().c_str(), serverUrl.c_str());
  return true;
}

bool syncClock() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  if (tv.tv_sec < 1700000000) return false;  // saat henüz ayarlanmadı
  syncEpochMs = (int64_t)tv.tv_sec * 1000 + tv.tv_usec / 1000;
  syncMillis = millis();
  return true;
}

void uploadTask(void *) {
  HTTPClient http;
  String body;
  body.reserve(BATCH * 32 + 64);
  uint32_t lastSync = 0;
  uint32_t lastSuccess = millis();
  uint32_t lastReconnect = millis();
  esp_task_wdt_add(nullptr);
  connectKnown();

  for (;;) {
    esp_task_wdt_reset();
    vTaskDelay(pdMS_TO_TICKS(1000));

    uint32_t stuck = millis() - lastSuccess;
    if (stuck > RECONNECT_AFTER_MS && millis() - lastReconnect > RECONNECT_AFTER_MS) {
      Serial.println("1 dakikadır gönderilemiyor, Wi-Fi yeniden kuruluyor");
      lastReconnect = millis();
      esp_task_wdt_reset();
      connectKnown();
    }

    // Hiç bağlanamadıysak 15 sn'de bir yeniden tara (ör. hotspot sonradan açıldı)
    if (WiFi.status() != WL_CONNECTED && serverUrl.isEmpty() && millis() - lastReconnect > 15000) {
      lastReconnect = millis();
      connectKnown();
    }
    if (WiFi.status() != WL_CONNECTED) continue;
    if ((syncEpochMs == 0 || millis() - lastSync > 3600000) && syncClock()) lastSync = millis();
    if (syncEpochMs == 0) continue;

    // Bekleyen örnekleri (en fazla BATCH) kopyala; tampon taştıysa en eskiler zaten gitti
    xSemaphoreTake(lock, portMAX_DELAY);
    uint32_t head = pushed;
    if (head - sent > CAPACITY) {
      dropped += head - sent - CAPACITY;
      sent = head - CAPACITY;
    }
    uint32_t from = sent;
    uint32_t to = min(head, from + BATCH);
    body = "{\"device\":\"" + deviceId + "\",\"samples\":[";
    char item[48];
    for (uint32_t i = from; i < to; i++) {
      const Sample &s = ring[i % CAPACITY];
      snprintf(item, sizeof(item), "%s[%lld,%lu,%lu]", i == from ? "" : ",", toEpochMs(s.ms), s.red, s.ir);
      body += item;
    }
    body += "]}";
    xSemaphoreGive(lock);
    if (from == to) {
      lastSuccess = millis();  // gönderilecek bir şey yok, takılma sayılmaz
      continue;
    }

    // Bağlantıyı yeniden kullanma: sunucu yeniden başlarsa eski soket ölü kalır ve her istek -1 döner.
    // Saniyede bir istek için her seferinde yeni bağlantı açmak sorun değil.
    http.setReuse(false);
    http.begin(serverUrl);
    http.setConnectTimeout(3000);
    http.setTimeout(3000);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Cihaz-Anahtari", CIHAZ_ANAHTARI);
    int code = http.POST(body);
    http.end();

    if (code == 200) {
      xSemaphoreTake(lock, portMAX_DELAY);
      if (sent == from) sent = to;  // bu arada tampon taşıp sent ilerlediyse dokunma
      xSemaphoreGive(lock);
      lastSuccess = millis();
    } else {
      Serial.printf("Gönderilemedi (HTTP %d), tekrar denenecek\n", code);
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);

  ring = (Sample *)malloc(sizeof(Sample) * CAPACITY);
  lock = xSemaphoreCreateMutex();
  if (!ring) {
    Serial.println("HATA: Tampon için bellek yok");
    while (true) delay(1000);
  }

  Wire.begin(21, 22);
  if (!sensor.begin(Wire, I2C_SPEED_FAST)) {
    Serial.println("HATA: Sensör bulunamadı. Kabloları kontrol et (VIN-3V3, GND-GND, SDA-D21, SCL-D22).");
    while (true) delay(1000);
  }
  // parlaklık, ortalama, mod (2 = kırmızı + IR), örnekleme hızı, darbe genişliği, ADC aralığı
  sensor.setup(60, 4, 2, 100, 411, 16384);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  // Wi-Fi henüz başlamadığı için WiFi.macAddress() sıfır döner; kimliği yongadaki MAC'ten al
  uint64_t efuse = ESP.getEfuseMac();
  uint8_t mac[6];
  for (int i = 0; i < 6; i++) mac[i] = (efuse >> (8 * i)) & 0xff;
  char id[20];
  snprintf(id, sizeof(id), "esp32-%02x%02x%02x", mac[3], mac[4], mac[5]);
  deviceId = id;
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  MDNS.begin(deviceId.c_str());

  Serial.printf("Cihaz: %s, %d bilinen ağ\n", deviceId.c_str(), NETWORK_COUNT);
  if (esp_reset_reason() == ESP_RST_TASK_WDT) Serial.println("Not: önceki çalışmada bir görev takıldı, watchdog kartı yeniden başlattı");
  esp_task_wdt_config_t wdt = {.timeout_ms = WATCHDOG_MS, .idle_core_mask = 0, .trigger_panic = true};
  esp_task_wdt_reconfigure(&wdt);
  enableLoopWDT();
  xTaskCreatePinnedToCore(uploadTask, "upload", 8192, nullptr, 1, nullptr, 0);
}

void loop() {
  int n = sensor.check();
  if (n > 0) {
    // Aynı anda birden fazla örnek geldiyse zamanlarını geriye doğru dağıt
    uint32_t now = millis();
    xSemaphoreTake(lock, portMAX_DELAY);
    for (int k = 0; sensor.available(); k++) {
      Sample &s = ring[pushed % CAPACITY];
      s.ms = now - (n - 1 - k) * SAMPLE_MS;
      s.red = sensor.getFIFORed();
      s.ir = sensor.getFIFOIR();
      sensor.nextSample();
      pushed++;
    }
    xSemaphoreGive(lock);
  }

  static uint32_t lastStatus = 0;
  if (millis() - lastStatus > STATUS_EVERY_MS) {
    lastStatus = millis();
    bool wifi = WiFi.status() == WL_CONNECTED;
    Serial.printf("Wi-Fi: %s%s  saat: %s  okunan: %lu  gönderilen: %lu  bekleyen: %lu  kayıp: %lu\n",
                  wifi ? "bağlı " : "YOK",
                  wifi ? WiFi.localIP().toString().c_str() : "",
                  syncEpochMs ? "tamam" : "bekleniyor",
                  pushed, sent, pushed - sent, dropped);
  }
  delay(5);
}

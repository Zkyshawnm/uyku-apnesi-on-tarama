// Bu dosyayı "secrets.h" adıyla kopyalayıp kendi bilgilerini yaz. secrets.h depoya girmez.
#pragma once

#define WIFI_SSID      "evdeki-wifi-adi"   // ESP32 sadece 2.4 GHz ağlara bağlanır
#define WIFI_PASSWORD  "wifi-sifresi"
#define SERVER_URL     "http://192.168.1.101:8003/api/samples"
// İsteğe bağlı ikinci ağ (ör. telefon hotspot'u). Kart hangisini bulursa ona bağlanır.
// #define WIFI2_SSID     "telefon-hotspot-adi"
// #define WIFI2_PASSWORD "hotspot-sifresi"
// #define SERVER2_URL    "http://172.20.10.2:8003/api/samples"
// İsteğe bağlı: Mac'in ağdaki adı (scutil --get LocalHostName). Bulunursa IP yerine bu kullanılır.
// #define SERVER_MDNS    "Mac-Adi"

#define CIHAZ_ANAHTARI "uyku-demo"         // sunucudaki UYKU_CIHAZ_ANAHTARI ile aynı

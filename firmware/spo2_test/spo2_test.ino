// SpO2 testi: her saniye son 4 saniyelik veriden SpO2 ve nabız hesaplar (Maxim algoritması).
// Bağlantı: VIN -> 3V3, GND -> GND, SDA -> D21, SCL -> D22
#include <Wire.h>
#include "MAX30105.h"
#include "spo2_algorithm.h"

MAX30105 sensor;

const int BUFFER_LEN = 100;  // 25 örnek/sn x 4 sn
const int STEP = 25;         // her saniye 25 yeni örnek
const uint32_t FINGER_IR = 50000;

uint32_t irBuffer[BUFFER_LEN];
uint32_t redBuffer[BUFFER_LEN];
int32_t spo2, heartRate;
int8_t validSpo2, validHeartRate;

void readSample(int i) {
  while (!sensor.available()) sensor.check();
  redBuffer[i] = sensor.getRed();
  irBuffer[i] = sensor.getIR();
  sensor.nextSample();
}

void compute() {
  if (irBuffer[BUFFER_LEN - 1] < FINGER_IR) {
    Serial.println("Parmak yok");
    return;
  }
  maxim_heart_rate_and_oxygen_saturation(irBuffer, BUFFER_LEN, redBuffer, &spo2, &validSpo2, &heartRate, &validHeartRate);
  Serial.printf("SpO2=%d%s  Nabız=%d%s\n",
                spo2, validSpo2 ? "" : " (geçersiz)",
                heartRate, validHeartRate ? "" : " (geçersiz)");
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Wire.begin(21, 22);
  if (!sensor.begin(Wire, I2C_SPEED_FAST)) {
    Serial.println("HATA: Sensör bulunamadı. Kabloları kontrol et (VIN-3V3, GND-GND, SDA-D21, SCL-D22).");
    while (true) delay(1000);
  }
  // parlaklık, ortalama, mod (2 = kırmızı + IR), örnekleme hızı, darbe genişliği, ADC aralığı
  sensor.setup(60, 4, 2, 100, 411, 4096);
  Serial.println("Sensör bulundu. İlk ölçüm için 4 saniye veri toplanıyor...");
  for (int i = 0; i < BUFFER_LEN; i++) readSample(i);
  compute();
}

void loop() {
  // Pencereyi 1 saniye kaydır: eski 25 örneği at, 25 yenisini oku
  for (int i = STEP; i < BUFFER_LEN; i++) {
    redBuffer[i - STEP] = redBuffer[i];
    irBuffer[i - STEP] = irBuffer[i];
  }
  for (int i = BUFFER_LEN - STEP; i < BUFFER_LEN; i++) readSample(i);
  compute();
}

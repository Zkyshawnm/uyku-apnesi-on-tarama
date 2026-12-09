// Ham sinyal akışı: her örnek için "ms,red,ir" satırı yazar. Nabız ve SpO2 bilgisayarda hesaplanır.
// Bağlantı: VIN -> 3V3, GND -> GND, SDA -> D21, SCL -> D22
#include <Wire.h>
#include "MAX30105.h"

MAX30105 sensor;

void setup() {
  Serial.begin(115200);
  delay(500);
  Wire.begin(21, 22);
  if (!sensor.begin(Wire, I2C_SPEED_FAST)) {
    Serial.println("# HATA: Sensör bulunamadı");
    while (true) delay(1000);
  }
  // parlaklık, ortalama, mod (2 = kırmızı + IR), örnekleme hızı, darbe genişliği, ADC aralığı
  // 100 Hz / 4 ortalama = saniyede 25 örnek
  sensor.setup(60, 4, 2, 100, 411, 16384);
  Serial.println("# ms,red,ir");
}

void loop() {
  sensor.check();
  while (sensor.available()) {
    Serial.printf("%lu,%lu,%lu\n", millis(), sensor.getFIFORed(), sensor.getFIFOIR());
    sensor.nextSample();
  }
}

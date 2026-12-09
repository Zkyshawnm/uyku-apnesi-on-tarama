// Sensör testi: MAX30102'nin bağlı olduğunu doğrular, parmak algılar ve nabzı yazdırır.
// Bağlantı: VIN -> 3V3, GND -> GND, SDA -> D21, SCL -> D22
#include <Wire.h>
#include "MAX30105.h"   // SparkFun kütüphanesi MAX30102'yi de destekler
#include "heartRate.h"

MAX30105 sensor;

const byte RATE_SIZE = 4;  // son 4 atımın ortalaması
byte rates[RATE_SIZE];
byte rateSpot = 0;
long lastBeat = 0;
int bpmAvg = 0;

void setup() {
  Serial.begin(115200);
  delay(500);
  Wire.begin(21, 22);
  if (!sensor.begin(Wire, I2C_SPEED_FAST)) {
    Serial.println("HATA: Sensör bulunamadı. Kabloları kontrol et (VIN-3V3, GND-GND, SDA-D21, SCL-D22).");
    while (true) delay(1000);
  }
  Serial.println("Sensör bulundu! Parmağını sensöre hafifçe koy, bastırma.");
  sensor.setup();
  sensor.setPulseAmplitudeRed(0x0A);
  sensor.setPulseAmplitudeGreen(0);
}

void loop() {
  long ir = sensor.getIR();

  if (checkForBeat(ir)) {
    long delta = millis() - lastBeat;
    lastBeat = millis();
    float bpm = 60 / (delta / 1000.0);
    if (bpm > 20 && bpm < 255) {
      rates[rateSpot++] = (byte)bpm;
      rateSpot %= RATE_SIZE;
      bpmAvg = 0;
      for (byte i = 0; i < RATE_SIZE; i++) bpmAvg += rates[i];
      bpmAvg /= RATE_SIZE;
    }
  }

  static unsigned long lastPrint = 0;
  if (millis() - lastPrint > 1000) {
    lastPrint = millis();
    if (ir < 50000) {
      Serial.println("Parmak yok");
    } else {
      Serial.print("IR=");
      Serial.print(ir);
      Serial.print("  Nabız=");
      Serial.println(bpmAvg);
    }
  }
}

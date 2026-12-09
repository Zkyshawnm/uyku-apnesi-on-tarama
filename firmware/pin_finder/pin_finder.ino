// Bağlantı teşhisi: MAX30102'yi (adres 0x57) bulmak için olası bütün SDA/SCL pin çiftlerini dener.
#include <Wire.h>

// 30 pinli ESP32 kartında I2C için kullanılabilecek pinler (6-11 flash'a ayrılmış, 34-39 sadece giriş)
const int PINS[] = {2, 4, 5, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33};
const int N = sizeof(PINS) / sizeof(PINS[0]);

bool probe(int sda, int scl) {
  Wire.begin(sda, scl, 100000);
  Wire.setTimeOut(20);
  Wire.beginTransmission(0x57);
  bool ok = Wire.endTransmission() == 0;
  Wire.end();
  return ok;
}

void setup() {
  Serial.begin(115200);
  delay(500);
}

void loop() {
  Serial.println("Taranıyor...");
  int found = 0;
  for (int i = 0; i < N; i++) {
    for (int j = 0; j < N; j++) {
      if (i != j && probe(PINS[i], PINS[j])) {
        Serial.printf("BULUNDU: SDA=D%d  SCL=D%d\n", PINS[i], PINS[j]);
        found++;
      }
    }
  }
  if (!found) Serial.println("Hiçbir pin çiftinde sensör yok");
  delay(2000);
}

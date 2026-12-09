// Bağlantı teşhisi: her saniye I2C hattını tarar. MAX30102 bağlıysa 0x57 adresinde görünür.
#include <Wire.h>

void setup() {
  Serial.begin(115200);
  delay(500);
  Wire.begin(21, 22);
  Serial.println("I2C tarama başladı (SDA=D21, SCL=D22)");
}

void loop() {
  int found = 0;
  for (byte addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      Serial.printf("Cihaz bulundu: 0x%02X%s\n", addr, addr == 0x57 ? "  <- MAX30102" : "");
      found++;
    }
  }
  if (!found) Serial.println("Hiçbir cihaz yok");
  delay(1000);
}

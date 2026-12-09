# Uyku Apnesi Ön Tarama Cihazı

Evde gece boyunca parmaktan SpO₂ ve nabız ölçen, sabah "uyku apnesi riski" raporu üreten
düşük maliyetli ön tarama cihazı. Teşhis koymaz.

## Çalıştırma

```bash
./run.sh
```

Tarayıcıda http://localhost:8003 adresini aç. ESP32 aynı ev ağında olmalı.

## Hesap, profil ve anket

- Herkes kendi hesabıyla giriş yapar (e-posta + şifre). Hesap açarken KVKK açık rıza onayı alınır.
  Giriş yapmayan kayıt başlatamaz; herkes yalnızca kendi kayıtlarını ve raporlarını görür.
- Profil: yaş, cinsiyet, boy, kilo, boyun çevresi (vücut kitle indeksi buradan hesaplanır).
- **STOP-BANG anketi** (`backend/app/screening.py`): S, T, O, P soruları kullanıcıya sorulur; B, A, N, G profilden
  hesaplanır. 0-2 düşük, 3-4 orta, 5-8 yüksek risk.
- Raporda sensör sonucu (ODI) ve anket birleştirilir: **düşük / dikkat / önemli**. İsteğe bağlı sabah tansiyonu
  ≥140/90 ise ayrıca not düşülür.

## Gece kaydı

1. Sensörü parmağa tak, bantla sabitle. Ana sayfadaki sinyal kartı yeşil ("Sinyal iyi") olmalı;
   kırmızı/sarıysa kartta ne yapılacağı yazar.
2. Bilgisayar prizde ve kapağı açık kalsın. "Kaydı başlat"a bas: sinyal 30 sn iyi kalınca kayıt kendiliğinden
   başlar (90 sn'de olmazsa "Yine de başlat" seçeneği çıkar). Kayıt sürerken Mac uykuya geçmez.
3. Sabah "Kaydı bitir ve raporu oluştur"a bas.

Wi-Fi koparsa ya da sunucu yeniden başlarsa ESP32 ~5 dakikalık veriyi bekletir ve bağlantı gelince gönderir;
dakikada bir Wi-Fi'yi yeniden kurar ama ağ kesintisinde kendini yeniden başlatmaz (tampon RAM'de, silinirdi).
Kart bir ağ çağrısında gerçekten takılırsa 30 sn'lik watchdog onu yeniden başlatır.

## Arayüz

Sayfalar: **Bu gece** (`index.html`: sensör durumu, canlı ölçüm, kayıt, gece modu, son gece), **Geceler**
(`geceler.html`: gidişat ve bütün kayıtlar), **Rapor** (`rapor.html`), **Profil** (`profil.html`), **Nasıl çalışır**
(`nasil.html`: yöntem, doğruluk sonuçları, sınırlamalar), **Sık sorulanlar** (`sss.html`: 17 sabit cevap, arama; rapor sonuca göre ilgili soruları bağlar — yapay zekâ asistanı bilinçli olarak eklenmedi, veriler evden çıkmasın ve doğrulanmamış tıbbi cümle kurulmasın diye), **KVKK** (`kvkk.html`: aydınlatma metni). Ortak menü, logo,
Türkçe sayı biçimi ve bildirimler `ui.js`'te. Dar ekranda menü alta sabitlenir (Android uygulaması da aynı sayfaları açar).
Kayıt başlayınca ekran **gece moduna** (siyah, saat ve kayıt süresi) geçer. İlk girişte 3 adımlık kullanım rehberi
çıkar; `/#tanitim` ile yeniden açılır. Menüde **A+** (büyük yazı) ve **tema** (telefonun ayarı / gündüz / gece) düğmeleri var.
Sensör bağlı değilken ana sayfada "Bağlanmıyor mu?" kontrol listesi çıkar.

- **Rapor:** en üstte değerlendirmeye göre "Sonraki adımlar"; sabah notu (uyku etiketleri + kısa not, doktor çıktısına
  girer); SpO₂ grafiğinde gezinince o anın değerleri, olay listesinden bir satıra dokununca olay grafikte işaretlenir;
  "Olayları CSV indir" (`/api/recordings/{id}/events.csv`, Excel Türkçe biçimi).
- **Nefes tutma testi** (`nefes.html`, R5): 20 sn bazal → en fazla 30 sn nefes tutma → 40 sn toparlanma; bazalden
  ≥ 3 puan düşüş "yakalandı" sayılır. Sonuçlar `breath_tests` tablosuna kaydedilir (`/api/breath-tests`), hesap
  silinince onlar da silinir. Gönüllülerle yapmadan önce etik onay gerekir.
- ODI rozeti her sayfada aynı kural: ODI3 ≥ 10 ise kırmızı ve "doktora görün" (raporun "önemli" sonucuyla aynı).

## Gidişat, rapor, KVKK

- **Gidişat**: ana sayfada son 14 gecenin ODI'si ve en düşük SpO₂'si; son 3 gecenin ortalaması.
- **Rapor**: sade dille "Kısaca" özeti, her ölçümün açıklaması; yazdırınca hekim için teknik tablo çıkar.
- **KVKK**: profil sayfasından verilerini indir (JSON) ve hesabı sil (şifreyle; kayıtlar ve ham verileri dahil).
  Rapor sayfasından tek bir gece silinebilir. Hiçbir geceye ait olmayan ham veri 24 saat sonra kendiliğinden silinir.

## Android uygulaması (`android/`)

Sunucunun web arayüzünü tam ekran açan küçük bir Android uygulaması (mağazaya konmaz, APK elle kurulur).
İlk açılışta bilgisayardaki sunucuyu aynı Wi-Fi ağında **otomatik bulur** (ya da IP elle yazılır); adres
sonradan geri tuşu → "Sunucu adresini değiştir" ile değişir. Rapordaki "Doktor için yazdır / PDF" Android'in
yazdırma ekranını açar; "Verilerimi indir" dosyayı İndirilenler'e kaydeder.

```bash
cd android
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
./gradlew assembleDebug                         # app/build/outputs/apk/debug/app-debug.apk
$ANDROID_HOME/platform-tools/adb install -r app/build/outputs/apk/debug/app-debug.apk   # USB hata ayıklama açıkken
```

## Donanım

| MAX30102 | ESP32 |
|---|---|
| VIN | 3V3 |
| GND | GND |
| SDA | D21 |
| SCL | D22 |

`firmware/wifi_logger/secrets.example.h` dosyasını `secrets.h` olarak kopyalayıp Wi-Fi bilgilerini
yaz (sadece 2.4 GHz). İkinci bir ağ (ör. telefon hotspot'u, iPhone'da "Uyumluluğu En Üst Düzeye Çıkar"
açık olmalı) `WIFI2_*` ile eklenebilir; kart hangisini bulursa ona bağlanır. `SERVER_MDNS` verilirse sunucuyu
Mac'in adıyla bulur, IP değişse de çalışır. Sonra:

```bash
cd firmware/wifi_logger
arduino-cli compile --fqbn esp32:esp32:esp32 .
arduino-cli upload  --fqbn esp32:esp32:esp32 -p /dev/cu.usbserial-0001 .
```

## Mimari

```
MAX30102 --I2C--> ESP32 --Wi-Fi, saniyede 26 ham örnek--> FastAPI --> SQLite (data/uyku.db)
                                                             |
                                       kayıt bitince: report.py --> sabah raporu
```

| Dosya | İçerik |
|---|---|
| `firmware/wifi_logger/` | Karttaki kod: sensörü okur, tamponlar, Wi-Fi ile gönderir |
| `backend/app/main.py` | Veri alma, canlı ölçüm, kayıt başlat/bitir, rapor uçları |
| `backend/app/ppg.py` | Canlı nabız ve SpO₂ (son 8 sn) |
| `backend/app/report.py` | Gece raporu algoritması |
| `frontend/` | Ana sayfa, rapor, profil/anket sayfaları |
| `backend/app/screening.py` | STOP-BANG, VKİ, ölçüm + anket birleşik değerlendirme |
| `tools/sentetik_gece.py` | Olay sayısı bilinen yapay gece üretir: `python tools/sentetik_gece.py <e-posta> 480 18 [kaç gece önce]` |
| `tools/analyze.py`, `tools/serial_read.py` | USB üzerinden ham kayıt ve analiz |

## Algoritma (report.py)

1. **Saniyelik SpO₂/nabız:** 0.7–3.5 Hz bant geçiren filtre, 4 sn pencerede R = (AC/DC)kırmızı / (AC/DC)IR,
   SpO₂ ≈ 110 − 25·R. Nabız atımlar arası süreden.
2. **Temizleme:** Parmak yokken, 50–105 dışı değerler, perfüzyon indeksi medyanın 4 katı üstü/5'te biri altı
   (hareket), saniyede %4'ten hızlı değişimler atılır; atılan saniyelerin iki yanından 2'şer sn daha atılır ve
   arada kalan 10 sn'den kısa "geçerli" parçalar da atılır (hareketin ortasındaki tek tük değerler artefakttır).
3. **Bazal:** Önceki 2 dakikanın 90. yüzdeliği.
4. **Desatürasyon:** 5 sn medyanla yumuşatılmış SpO₂'nin bazalın en az %3 altında en az 10 sn kalması.
5. **Skorlar:** ODI3, ODI4 (geçerli saat başına), en düşük ve ortalama SpO₂, %90 altında süre.
   Risk ODI3'e göre: <5 normal, 5–15 hafif, 15–30 orta, ≥30 ağır.

6. Raporda mutlak "en düşük SpO₂" yerine öncelikle **bazalden en büyük düşüş** gösterilir (sensör kalibre değil).

### Doğrulama

**Yapay geceler** (`python tools/dogrulama_sentetik.py 480 3 20`): 8 saatlik, olay sayısı bilinen 12 gece
(saatte 3/12/18/35 olay, her biri 3 farklı tohum, 20 dk'da bir 5 sn hareket). ODI mutlak hatası ortalama %3,9,
en çok %6,7; risk kategorisi 12/12 doğru. Hareket 5 dk'da bire çıkınca ortalama %4,6, en çok %13,3 (saatte 3 olaylı
bir gecede 0,4 olay/saat). En düşük SpO₂ hiçbir gecede gerçeğin altına düşmedi (düzeltmeden önce 12 gecenin 9'unda
%80'in altında, en kötü %50 görülüyordu).

**UCDDB** (`python tools/dogrulama_ucddb.py`): PhysioNet'teki 25 PSG gecesinin hastane oksimetresi SpO₂ kanalına
2–5. adımlar uygulanıp uyku laboratuvarının AHI'siyle karşılaştırıldı (veri `data/ucddb/`, ~780 MB).

| Ölçüt | Sonuç |
|---|---|
| ODI3 – AHI Spearman korelasyonu | 0,87 |
| ODI3 − AHI | ortalama −6,1, SS 6,9 olay/saat (ODI, AHI'den düşük çıkıyor) |
| AHI ≥ 15 için ODI3 ≥ 15 | duyarlılık %79 (11/14), özgüllük %91 (10/11) |
| AHI ≥ 15 için ODI3 ≥ 10 | duyarlılık %93 (13/14), özgüllük %82 (9/11) — eşik aynı veriden seçildi |
| Birini-dışarıda-bırak (eşik 24 geceden seçilip 25.'de test) | duyarlılık %86 (12/14), özgüllük %82 (9/11) |
| Aynı risk kategorisi | 16/25 |

Not: UCDDB'de ham PPG yok; PPG→SpO₂ adımı burada test edilmiyor. 25 gece küçük bir örneklem; güven aralıkları geniş.

## Yapılacaklar

- [x] UCDDB (PhysioNet) gerçek apne kayıtlarıyla doğrulama, duyarlılık/özgüllük
- [x] Tarama eşiği: ODI3 ≥ 10 → "önemli / doktora görün" (biyomedikal ekip onayladı; `report.REFER_ODI`). Şiddet bantları 5/15/30 aynen duruyor
- [ ] Eşiklerin ve risk metinlerinin biyomedikal ekipçe kaynaklardan doğrulanması
- [ ] STOP-BANG soru metinleri ve boyun eşiğinin (40 cm; bazı sürümlerde cinsiyete göre) doğrulanması
- [ ] Parmak algılama eşiğinin (IR > 30.000) farklı kişilerle doğrulanması
- [x] Hesap ve veri silme (KVKK)
- [x] Hareket artefaktları "en düşük SpO₂"yi yanıltıcı düşürüyordu (yapay gecelerde %50–65) — düzeltildi
- [x] Kayda bağlı olmayan ham veri (canlı ekran/test) 24 saat sonra otomatik silinir (açılışta ve saatte bir; `UYKU_HAM_SAKLA_SAAT` ile değişir)
- [ ] Bir gece gerçek kayıt

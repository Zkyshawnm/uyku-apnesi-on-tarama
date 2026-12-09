# Final rapor için toplanan sonuçlar

2. ödevden (teslim edildi, değiştirilmeyecek) sonra elde edilen gerçek ölçümler.

## R2 — Bağlantı kesintisinde veri kaybı (9 Aralık 2026, 17:09–17:24)
Yöntem: ESP32 hotspot üzerinden veri gönderirken Mac'teki sunucu kapatıldı, sonra açıldı; kesinti çevresindeki ±60 sn ile birlikte veritabanındaki örnek zaman damgaları incelendi.

| Test | Kesinti | Kesinti boyunca kurtarılan örnek | Boşluk | Sonuç |
|---|---|---|---|---|
| 1 | 271 sn | 7.167 (beklenen ≈ 7.129) | yok; en uzun aralık 43 ms (medyan 36 ms) | Hiç kayıp yok |
| 2 | 361 sn | 7.594 (≈ 287 sn) | tek boşluk: kesintinin başında 75,8 sn | Tampon (7.800 örnek ≈ 5 dk) doldu, en eski örnekler beklendiği gibi atıldı |

Yorum: 5 dakikanın altındaki kesintiler kayıpsız; daha uzun kesintide yalnızca tampon kapasitesini aşan en eski bölüm kaybolur. Firmware bu sırada yeniden başlamadı (2. ödevdeki düzeltme doğrulandı).

## R1 — Gerçek gece kaydı (ekipten)
| Gece | Süre | Geçerli | ODI3 | Ort. SpO₂ | En düşük | Ort. nabız | Not |
|---|---|---|---|---|---|---|---|
| 6–7 Aralık 2026 | 4,85 sa (21:22–02:13) | 4,83 sa (%99,5) | 0 | %98,3 | %92 | 76 | Kayıt 02:13'te kullanıcı tarafından bitirildi; hedef ≥ 6 sa tutmadı |

Kırpma kontrolü: bu gecenin örneklerinin yalnızca %0,1'i 100'ün üstünde; kırpmasız analizde de 0 olay.

## R5 — Nefes tutma testleri
Tüm denemeler (başarısızlar dahil) raporlanmalı.

| # | Tarih | Tutma | Bazal → en düşük | Düşüş | ≥ 3 puan? | Yöntem |
|---|---|---|---|---|---|---|
| 1 | 3 Ara 22:54 | 30 sn | 100 → 96,2 | 3,8 | evet | bilinmiyor |
| 2 | 9 Ara 16:28 | 18 sn | 100 → 99,4 | 0,6 | hayır | derin nefes alıp tutma |
| 3 | 9 Ara 16:44 | 30 sn | 100 → 99,3 | 0,7 | hayır | derin nefes alıp tutma |
| 4 | 9 Ara | — | — | — | — | kullanıcı sildi, değer yok (sayılmaz) |
| 5 | 9 Ara 16:50 | 21 sn | 100,5 → 97,5 | 3,0 | evet | normal nefes verip tutma |
| 6 | 9 Ara 16:56 | 22 sn | 100,9 → 94,7 | 6,2 | evet | normal nefes verip tutma |
| 7 | 9 Ara 16:57 | 20 sn | 99,9 → 93,9 | 6,0 | evet | normal nefes verip tutma |
| 8 | 9 Ara 17:01 | 26 sn | 103,4 → 95,4 | 8,0* | evet | normal nefes verip tutma |

Toplam: 7 kayıtlı denemenin 5'i (%71; hedef %80). Nefes verip tutma yöntemiyle 4/4.
\* Test 8 ham değeri 15,5 puandı; 8 sn'de 102→88 inip 2 sn'de geri çıkan bölüm hareket artefaktıydı. Hareket filtresi eklendikten sonra yeniden hesaplandı (8,0). Bazal (103,4) da şüpheli derecede yüksek; bu test daha az güvenilir.
Düşüşün en dibi nefes tutmaya başladıktan ≈ 25–35 sn sonra (dolaşım gecikmesi; test 6'da bariz).

## 2. ödevden sonraki değişiklikler
- Nefes testi: hareket filtresi (≥ 4 puan/sn sıçrama ya da > 2,5 sn kesinti çevresi atılır); düşüş kırpılmamış SpO₂'den hesaplanır; talimat "normal nefes verip tut" olarak değişti.
- Doktor çıktısı: yalnızca-çıktı bölümleri (teknik bilgi, sabah notu) bir CSS hatası yüzünden basılmıyordu; düzeltildi; çıktı 3 sayfadan 2 sayfaya indi; tekrar eden cümle kaldırıldı.
- Olay yoksa CSV düğmesi gizlenir, dosyaya açıklama satırı yazılır.
- Sık sorulanlar sayfası (17 soru) ve yapay zekâ asistanı kararı (2. ödevde zaten var).
- Android uygulaması 1.1: indirilen dosyayı açma.
- ESP32'ye üçüncü bilinen ağ eklendi.

## Hâlâ yapılacak (2. ödevde söz verilenler)
- R1: 2–3 tam gece (≥ 6 sa), mümkünse ekipten başka biri de
- R5: 3 test daha (nefes verip tutma) → hedef %80
- R8/R9: ≥ 8 gönüllüyle kurulum süresi, SUS, rapor anlama testi
- R10: fişler
- Etik kurul başvurusu durumu
- 3D baskı parmak klipsi (yetişmezse "yumuşak bantla devam edildi")

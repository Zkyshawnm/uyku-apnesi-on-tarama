"""Ham sensör kaydından (ms,red,ir) nabız ve SpO2 hesaplar.

Kullanım: python analyze.py data/ham_kayit.csv
"""
import sys

import numpy as np
from scipy.signal import butter, filtfilt, find_peaks

FINGER_IR = 30000  # backend/app/ppg.py ile aynı
WINDOW_S = 4


def spo2_linear(r: float) -> float:
    # Literatürde sık kullanılan doğrusal yaklaşım; ticari oksimetreyle kalibre edilecek
    return 110 - 25 * r


def main(path: str) -> None:
    d = np.loadtxt(path, delimiter=",")
    # Kart kayıt sırasında yeniden başladıysa zaman sıfırlanır: sadece son açılıştan sonrasını al
    restarts = np.where(np.diff(d[:, 0]) <= 0)[0]
    if len(restarts):
        d = d[restarts[-1] + 1:]
    t, red, ir = d[:, 0] / 1000, d[:, 1], d[:, 2]
    fs = 1 / np.median(np.diff(t))
    print(f"Örnekleme: {fs:.1f} Hz, süre {t[-1] - t[0]:.0f} sn")

    idx = np.where(ir > FINGER_IR)[0]
    if not len(idx):
        print("Kayıtta parmak yok")
        return
    segments = np.split(idx, np.where(np.diff(idx) != 1)[0] + 1)
    seg = max(segments, key=len)
    print(f"Parmak sensörde: toplam {len(idx) / fs:.0f} sn, en uzun kesintisiz bölüm {len(seg) / fs:.0f} sn")

    r, i, tt = red[seg], ir[seg], t[seg]
    b, a = butter(2, [0.7 / (fs / 2), 3.5 / (fs / 2)], btype="band")
    irf, redf = filtfilt(b, a, i), filtfilt(b, a, r)

    # Parmak ucundaki kan hacmi arttıkça IR emilimi artar, sinyal düşer: atımlar çukurlardır
    beats, _ = find_peaks(-irf, distance=fs * 0.33, prominence=np.std(irf) * 0.5)
    if len(beats) > 2:
        print(f"Nabız: {60 / np.median(np.diff(tt[beats])):.0f} atım/dk ({len(beats)} atım)")

    print("4 saniyelik pencerelerde SpO2:")
    n = int(WINDOW_S * fs)
    for s in range(0, len(seg) - n + 1, n):
        w = slice(s, s + n)
        ratio = (np.std(redf[w]) / np.mean(r[w])) / (np.std(irf[w]) / np.mean(i[w]))
        print(f"  {tt[s] - tt[0]:5.1f} sn   R={ratio:.3f}   SpO2 ≈ %{spo2_linear(ratio):.0f}")


if __name__ == "__main__":
    main(sys.argv[1])

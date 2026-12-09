"""Ham kırmızı/IR sinyalinden nabız ve SpO2 hesabı."""
from __future__ import annotations

from typing import List, Optional

import numpy as np
from scipy.signal import butter, filtfilt, find_peaks

# Parmakla IR ≈ 50.000-54.000; parmak yokken yüzeyden yansıma ≈ 10.000-12.000 (ADC aralığı 16384, parlaklık 60).
# Eşik ikisinin ortası; farklı parmak kalınlıklarıyla doğrulanmalı.
FINGER_IR = 30000
MAX_IBI_CV = 0.25  # atımlar arası sürelerin değişkenlik katsayısı bundan büyükse nabız güvenilmez
MIN_SECONDS = 4


def spo2_linear(r):
    # Literatürde sık kullanılan doğrusal yaklaşım. Sensör ticari bir oksimetreyle kalibre edilmedi:
    # mutlak değerler yaklaşıktır, tarama bazala göre düşüşlere (ODI) dayanır.
    return 110 - 25 * r


# Canlı ekranda gösterilen sinyal durumları ve kullanıcıya söylenecek şey
QUALITY_TEXT = {
    "none": "Parmağının ucunu sensörün ışıklı penceresine tam oturt.",
    "settling": "Parmak algılandı, kıpırdamadan tut…",
    "moving": "Sinyal oynak: parmağını kıpırdatma, bant gevşek olabilir.",
    "good": "Sinyal iyi.",
}


def _result(quality: str, **extra) -> dict:
    base = {"finger": quality != "none", "hr": None, "spo2": None, "wave": [],
            "quality": quality, "quality_text": QUALITY_TEXT[quality]}
    return {**base, **extra}


def vitals(rows: List[tuple]) -> Optional[dict]:
    """rows: [(epoch_ms, red, ir), ...] — son birkaç saniyelik pencere.

    Parmak bir an kaysa da hemen "yok" denmez: son 1 sn parmak gösteriyorsa parmak var sayılır,
    nabız/SpO2 ise yalnızca parmağın kesintisiz durduğu son bölümden (en az MIN_SECONDS) hesaplanır.
    """
    if len(rows) < 10:
        return None
    d = np.asarray(rows, dtype=float)
    t, red, ir = d[:, 0] / 1000, d[:, 1], d[:, 2]
    if np.median(ir[t >= t[-1] - 1]) <= FINGER_IR:
        return _result("none")

    # Parmağın kesintisiz durduğu son bölüm
    below = np.flatnonzero(ir <= FINGER_IR)
    start = below[-1] + 1 if len(below) else 0
    t, red, ir = t[start:], red[start:], ir[start:]
    contact_s = float(t[-1] - t[0])
    if contact_s < MIN_SECONDS or len(t) < 10:
        return _result("settling", contact_s=round(contact_s, 1))
    fs = 1 / np.median(np.diff(t))

    b, a = butter(2, [0.7 / (fs / 2), 3.5 / (fs / 2)], btype="band")
    irf, redf = filtfilt(b, a, ir), filtfilt(b, a, red)
    # Grafik için ters çevrilmiş (atım yukarı) ve normalize edilmiş dalga
    wave = [round(float(x), 3) for x in -irf / (np.max(np.abs(irf)) or 1)]

    # Parmak ucundaki kan hacmi arttıkça IR emilimi artar, sinyal düşer: atımlar çukurlardır
    beats, _ = find_peaks(-irf, distance=fs * 0.33, prominence=np.std(irf) * 0.5)
    ibi = np.diff(t[beats])
    regular = len(ibi) >= 2 and np.std(ibi) / np.mean(ibi) < MAX_IBI_CV
    if not regular:
        # Düzenli atım yoksa sinyal gürültüdür: nabız da SpO2 de gösterilmez
        return _result("moving", contact_s=round(contact_s, 1), wave=wave)
    hr = 60 / float(np.median(ibi))

    ratio = (np.std(redf) / np.mean(red)) / (np.std(irf) / np.mean(ir))
    spo2 = min(100.0, spo2_linear(ratio))
    return _result(
        "good", contact_s=round(contact_s, 1), wave=wave,
        hr=round(hr), spo2=round(spo2, 1), ratio=round(float(ratio), 3),
    )

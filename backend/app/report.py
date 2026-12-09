"""Gece raporu: ham sinyalden saniyelik SpO2 ve nabız, temizleme, bazal seviye, desatürasyonlar, ODI.

Adımlar proje önerisindeki sırayı izler:
  1. saniyelik SpO2/nabız  2. temizleme  3. bazal seviye  4. desatürasyon tespiti  5. skorlar
"""
from __future__ import annotations

import math
import warnings
from typing import List, Optional

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view
from scipy.signal import butter, filtfilt, find_peaks

from .ppg import FINGER_IR, spo2_linear

WINDOW_S = 4           # SpO2 her saniye son 4 saniyeden hesaplanır
MIN_SEGMENT_S = 10     # bundan kısa parmaklı bölümler atılır
MAX_GAP_S = 1.0        # örnekler arasında bundan uzun boşluk varsa bölüm kesilir
MAX_JUMP = 4.0         # SpO2 saniyede bundan fazla değişemez: hareket ya da kayma
JUMP_PAD_S = 2         # atılan saniyelerin iki yanından da bu kadar at
MIN_RUN_S = 10         # temizlikten sonra bundan kısa kalan geçerli parçalar da atılır
PI_HIGH, PI_LOW = 4.0, 0.2  # perfüzyon indeksi medyanın 4 katından fazla / 5'te birinden az ise geçersiz
SMOOTH_S = 5           # olay tespitinden önce 5 sn'lik medyan
BASELINE_S = 120       # bazal: önceki 2 dakikanın 90. yüzdeliği
BASELINE_PCT = 0.9
BASELINE_MIN_VALID = 30
EVENT_MIN_S = 10       # en az 10 sn süren düşüş olay sayılır
MIN_RELIABLE_HOURS = 4
CHART_POINTS = 6000

# Eşikler AHI için kullanılan klinik eşiklerdir; biyomedikal ekip kaynaklardan doğrulayacak.
RISK = [
    (5, "normal", "Belirgin bir oksijen düşüşü örüntüsü görülmedi."),
    (15, "hafif", "Hafif düzeyde oksijen düşüşleri var. Horlama, gündüz uykululuk gibi şikâyetlerin varsa doktora danış."),
    (30, "orta", "Orta düzeyde oksijen düşüşleri var. Uyku laboratuvarında değerlendirme için doktora görünmen önerilir."),
    (math.inf, "ağır", "Sık oksijen düşüşleri var. En kısa sürede doktora görünmen önerilir."),
]


def _window_stats(x: np.ndarray, s: np.ndarray, e: np.ndarray):
    """x'in [s, e) aralıklarındaki ortalama ve standart sapması (kümülatif toplamlarla, döngüsüz)."""
    c1 = np.concatenate(([0.0], np.cumsum(x)))
    c2 = np.concatenate(([0.0], np.cumsum(x * x)))
    n = e - s
    mean = (c1[e] - c1[s]) / n
    var = (c2[e] - c2[s]) / n - mean ** 2
    return mean, np.sqrt(np.maximum(var, 0))


def _segments(t: np.ndarray, ir: np.ndarray) -> List[np.ndarray]:
    """Parmağın takılı olduğu ve verinin kesintisiz geldiği bölümlerin indeksleri."""
    idx = np.flatnonzero(ir > FINGER_IR)
    if not len(idx):
        return []
    split = np.flatnonzero((np.diff(idx) != 1) | (np.diff(t[idx]) > MAX_GAP_S)) + 1
    return [g for g in np.split(idx, split) if t[g[-1]] - t[g[0]] >= MIN_SEGMENT_S]


def per_second(rows: List[tuple], start_s: int, n: int):
    """1. adım: her saniye için SpO2, nabız ve perfüzyon indeksi (veri yoksa NaN)."""
    spo2, hr, pi = (np.full(n, np.nan) for _ in range(3))
    d = np.asarray(rows, dtype=float)
    t, red, ir = d[:, 0] / 1000, d[:, 1], d[:, 2]
    fs = 1 / np.median(np.diff(t))
    b, a = butter(2, [0.7 / (fs / 2), 3.5 / (fs / 2)], btype="band")

    for seg in _segments(t, ir):
        ts, rs, irs = t[seg], red[seg], ir[seg]
        rf, irf = filtfilt(b, a, rs), filtfilt(b, a, irs)

        secs = np.arange(math.ceil(ts[0] + WINDOW_S), math.floor(ts[-1]) + 1)
        k = secs.astype(int) - start_s
        keep = (k >= 0) & (k < n)
        secs, k = secs[keep], k[keep]
        if not len(secs):
            continue
        e = np.searchsorted(ts, secs, side="right")
        s = np.searchsorted(ts, secs - WINDOW_S, side="left")
        dc_r, _ = _window_stats(rs, s, e)
        dc_i, _ = _window_stats(irs, s, e)
        _, ac_r = _window_stats(rf, s, e)
        _, ac_i = _window_stats(irf, s, e)
        with np.errstate(divide="ignore", invalid="ignore"):
            ratio = (ac_r / dc_r) / (ac_i / dc_i)
            spo2[k] = spo2_linear(ratio)
            pi[k] = ac_i / dc_i

        # Nabız: atımlar arası sürelerden anlık nabız, 5 atımlık medyan, saniyelere enterpolasyon
        beats, _ = find_peaks(-irf, distance=fs * 0.33, prominence=np.std(irf) * 0.3)
        if len(beats) > 6:
            bt = ts[beats]
            inst = 60 / np.diff(bt)
            inst = np.median(sliding_window_view(inst, 5), axis=1)
            bt = bt[3:-2]
            ok = (inst > 30) & (inst < 200)
            if ok.sum() > 1:
                hr[k] = np.interp(secs, bt[ok], inst[ok])
    return spo2, hr, pi


def _drop_short_runs(s: np.ndarray, min_len: int) -> np.ndarray:
    """Geçersiz saniyeler arasında kalan kısa geçerli parçaları da at: hareketin ortasında tek tük
    'geçerli' görünen değerler genelde artefakttır ve medyan yumuşatma onları olay gibi yayar."""
    ok = np.isfinite(s)
    edges = np.diff(np.concatenate(([0], ok.astype(int), [0])))
    for a, b in zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1)):
        if b - a < min_len:
            s[a:b] = np.nan
    return s


def clean(spo2: np.ndarray, pi: np.ndarray) -> np.ndarray:
    """2. adım: fizyolojik olarak imkânsız değerleri ve hareket anlarını at."""
    s = np.where((spo2 >= 50) & (spo2 <= 105), np.minimum(spo2, 100), np.nan)
    bad = np.zeros(len(s), dtype=bool)
    if np.isfinite(pi).any():
        med = np.nanmedian(pi)
        with np.errstate(invalid="ignore"):
            bad |= (pi > PI_HIGH * med) | (pi < PI_LOW * med)
    with np.errstate(invalid="ignore"):
        bad |= np.abs(np.diff(s, prepend=np.nan)) > MAX_JUMP
    # Hareketin başı ve sonu da bozuktur (SpO2 4 sn'lik pencereden hesaplanır): iki yana pay bırak
    bad = np.convolve(bad, np.ones(2 * JUMP_PAD_S + 1), mode="same") > 0
    s[bad] = np.nan
    return _drop_short_runs(s, MIN_RUN_S)


def _rolling_nan(x: np.ndarray, width: int, fn) -> np.ndarray:
    half = width // 2
    padded = np.concatenate((np.full(half, np.nan), x, np.full(width - 1 - half, np.nan)))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        return fn(sliding_window_view(padded, width), axis=1)


def baseline(s: np.ndarray) -> np.ndarray:
    """3. adım: her saniye için önceki 2 dakikanın 90. yüzdeliği (en az 30 geçerli saniye varsa)."""
    n = len(s)
    win = sliding_window_view(np.concatenate((np.full(BASELINE_S, np.nan), s)), BASELINE_S)[:n]
    count = np.isfinite(win).sum(axis=1)
    ordered = np.sort(win, axis=1)  # NaN'lar sona gider
    pick = np.maximum(((count - 1) * BASELINE_PCT).astype(int), 0)
    base = np.where(count >= BASELINE_MIN_VALID, ordered[np.arange(n), pick], np.nan)
    # Boşlukları son bilinen bazal ile doldur
    last = np.maximum.accumulate(np.where(np.isfinite(base), np.arange(n), 0))
    return base[last]


def desaturations(s: np.ndarray, base: np.ndarray) -> List[dict]:
    """4. adım: SpO2'nin bazalin en az %3 altında en az 10 sn kaldığı olaylar."""
    with np.errstate(invalid="ignore"):
        below = np.isfinite(s) & np.isfinite(base) & (s <= base - 3)
    edges = np.diff(np.concatenate(([0], below.astype(int), [0])))
    events = []
    for a, b in zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1)):
        if b - a < EVENT_MIN_S:
            continue
        nadir = float(np.nanmin(s[a:b]))
        events.append({"start": int(a), "end": int(b), "nadir": round(nadir, 1),
                       "drop": round(float(base[a] - nadir), 1)})
    return events


def _downsample(x: np.ndarray, step: int, fn) -> list:
    pad = (-len(x)) % step
    x = np.concatenate((x, np.full(pad, np.nan))).reshape(-1, step)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        y = fn(x, axis=1)
    return [None if not np.isfinite(v) else round(float(v), 1) for v in y]


# Tarama eşiği: ODI3 bundan büyük/eşitse "doktora görün" denir. UCDDB'de (25 PSG gecesi) AHI ≥ 15 için
# birini-dışarıda-bırak ile duyarlılık %86, özgüllük %82 (tools/dogrulama_ucddb.py); biyomedikal ekip onayladı.
REFER_ODI = 10.0
REFER_TEXT = ("Oksijen düşüşleri tarama eşiğinin üstünde. Uyku laboratuvarında değerlendirme için "
              "doktora görünmen önerilir.")


def risk_level(odi3: float):
    level, text = next((lvl, txt) for limit, lvl, txt in RISK if odi3 < limit)
    if level == "hafif" and odi3 >= REFER_ODI:
        text = REFER_TEXT
    return level, text


def analyze(raw: np.ndarray, pi: Optional[np.ndarray] = None):
    """2–5. adımlar: saniyelik SpO2'den (ve varsa perfüzyon indeksinden) olaylar ve skorlar.
    Hem cihaz kayıtları hem de dışarıdan gelen saniyelik SpO2 (ör. UCDDB) için aynı kod çalışır."""
    if pi is None:
        pi = np.full(len(raw), np.nan)
    s = clean(raw, pi)
    smooth = _rolling_nan(s, SMOOTH_S, np.nanmedian)
    base = baseline(smooth)
    events = desaturations(smooth, base)

    valid = np.isfinite(smooth)
    valid_h = valid.sum() / 3600
    with np.errstate(invalid="ignore"):
        t90 = int((smooth < 90).sum())
    odi3 = len(events) / valid_h if valid_h else 0.0
    odi4 = sum(e["drop"] >= 4 for e in events) / valid_h if valid_h else 0.0
    summary = {
        "duration_h": round(len(raw) / 3600, 2),
        "valid_h": round(valid_h, 2),
        "valid_pct": round(100 * valid.mean(), 1),
        "events": len(events),
        "odi3": round(odi3, 1),
        "odi4": round(odi4, 1),
        "mean_spo2": round(float(np.nanmean(smooth)), 1) if valid.any() else None,
        "min_spo2": round(float(np.nanmin(smooth)), 1) if valid.any() else None,
        # Kalibrasyonsuz sensörde mutlak değerden daha güvenilir: kişinin kendi bazalinden düşüş
        "max_drop": max((e["drop"] for e in events), default=0.0),
        "median_drop": round(float(np.median([e["drop"] for e in events])), 1) if events else 0.0,
        "t90_min": round(t90 / 60, 1),
        "t90_pct": round(100 * t90 / valid.sum(), 1) if valid.any() else 0.0,
    }
    return smooth, base, events, summary


def build(rows: List[tuple], start_ms: int, end_ms: int) -> dict:
    start_s = start_ms // 1000
    n = max(1, int(end_ms // 1000 - start_s) + 1)
    report: dict = {"start_ms": start_ms, "end_ms": end_ms, "warnings": []}
    if len(rows) < 100:
        report["warnings"].append("Bu kayıtta yeterli veri yok.")
        report["summary"] = None
        return report

    raw, hr, pi = per_second(rows, start_s, n)
    smooth, base, events, summary = analyze(raw, pi)
    summary["mean_hr"] = round(float(np.nanmean(hr)), 0) if np.isfinite(hr).any() else None
    valid = np.isfinite(smooth)
    valid_h = summary["valid_h"]
    level, advice = risk_level(summary["odi3"])

    report["summary"] = summary
    report["risk"] = {"level": level, "advice": advice}
    if valid_h < MIN_RELIABLE_HOURS:
        report["warnings"].append(
            f"Geçerli kayıt süresi {valid_h:.1f} saat; güvenilir bir tarama için en az {MIN_RELIABLE_HOURS} saat gerekir."
        )
    if valid.mean() < 0.7:
        report["warnings"].append("Kaydın büyük kısmı geçersiz (parmak kaymış ya da çok hareket var).")

    report["events"] = events
    step = max(1, math.ceil(n / CHART_POINTS))
    report["chart"] = {
        "step": step,
        "spo2": _downsample(smooth, step, np.nanmin),  # düşüşler kaybolmasın diye en düşük değer
        "baseline": _downsample(base, step, np.nanmean),
        "hr": _downsample(hr, step, np.nanmean),
    }
    return report

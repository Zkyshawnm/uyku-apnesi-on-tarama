"""Test için yapay gece kaydı üretir: düşüş sayısı bilinen bir SpO2 eğrisinden ham kırmızı/IR sinyali.

Kullanım: python tools/sentetik_gece.py <e-posta> [dakika] [saatteki_olay]
Kaydı "sentetik" cihazı adıyla veritabanına ekler ve o kullanıcıya ait bitmiş bir gece kaydı oluşturur.
"""
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.db import Database  # noqa: E402

FS = 26.3
BASE_SPO2 = 96.0
DEVICE = "sentetik"


def spo2_curve(seconds: int, per_hour: float, rng) -> tuple:
    """Bazal %96; olay başına 20 sn'de %4-8 düşüş ve 10 sn'de toparlanma."""
    s = np.full(seconds, BASE_SPO2) + rng.normal(0, 0.3, seconds)
    count = int(per_hour * seconds / 3600)
    starts = np.sort(rng.choice(np.arange(180, seconds - 60, 60), size=count, replace=False)) if count else []
    for st in starts:
        depth = rng.uniform(4, 8)
        s[st:st + 20] -= np.linspace(0, depth, 20)
        s[st + 20:st + 30] -= np.linspace(depth, 0, 10)
    return s, len(starts)


def make_night(minutes: int, per_hour: float, seed: int, motion_every_min: int = 20):
    """Ham kırmızı/IR sinyali üretir. Döner: (t saniye, red, ir, beklenen olay, gerçek SpO2 eğrisi)."""
    rng = np.random.default_rng(seed)
    seconds = minutes * 60
    spo2, expected = spo2_curve(seconds, per_hour, rng)

    t = np.arange(0, seconds, 1 / FS)
    s = np.interp(t, np.arange(seconds), spo2)
    ratio = (110 - s) / 25  # ppg.spo2_linear'ın tersi
    hr = 62 + 4 * np.sin(2 * np.pi * t / 600)
    phase = 2 * np.pi * np.cumsum(hr / 60) / FS
    pulse = np.sin(phase) + 0.3 * np.sin(2 * phase)
    ir = 52000 * (1 + 0.004 * pulse) + rng.normal(0, 15, len(t))
    red = 46000 * (1 + 0.004 * ratio * pulse) + rng.normal(0, 15, len(t))

    # Hareket anları: 5 sn boyunca büyük gürültü (algoritma bunları atmalı)
    for st in rng.choice(np.arange(100, seconds - 10), size=max(1, minutes // motion_every_min), replace=False):
        m = (t >= st) & (t < st + 5)
        ir[m] += rng.normal(0, 2500, m.sum())
        red[m] += rng.normal(0, 2500, m.sum())
    return t, red, ir, expected, spo2


def main(email: str, minutes: int, per_hour: float, nights_ago: int = 0) -> None:
    seconds = minutes * 60
    t, red, ir, expected, _ = make_night(minutes, per_hour, 42 + nights_ago)

    end_ms = int(time.time() * 1000) - 60_000 - nights_ago * 86_400_000
    start_ms = end_ms - seconds * 1000
    ts = (start_ms + t * 1000).astype(np.int64)

    db = Database(Path(__file__).resolve().parents[1] / "data" / "uyku.db")
    user = db._one("SELECT id FROM users WHERE email = ?", (email.lower(),))
    if not user:
        sys.exit(f"{email} ile kayıtlı kullanıcı yok")
    # Aynı saatlere düşen önceki yapay kaydı sil: karışmasınlar (başka gecelere dokunma)
    db._exec("DELETE FROM samples WHERE device = ? AND ts BETWEEN ? AND ?", (DEVICE, start_ms, end_ms))
    db._exec("DELETE FROM recordings WHERE device = ? AND started_at < ? AND ended_at > ?", (DEVICE, end_ms, start_ms))
    rows = np.column_stack((ts, red.astype(np.int64), ir.astype(np.int64))).tolist()
    for i in range(0, len(rows), 50_000):
        db.insert_samples(DEVICE, rows[i:i + 50_000])
    rec_id = db.start_recording(DEVICE, start_ms, user["id"])
    db.stop_recording(rec_id, end_ms)
    print(f"Kayıt {rec_id}: {minutes} dk, {len(rows)} örnek, beklenen olay {expected} "
          f"(ODI ≈ {expected / (seconds / 3600):.1f})")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 60, float(sys.argv[3]) if len(sys.argv) > 3 else 20,
         int(sys.argv[4]) if len(sys.argv) > 4 else 0)

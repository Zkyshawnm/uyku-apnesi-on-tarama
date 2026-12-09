"""Yapay gecelerde algoritma doğrulaması (veritabanına yazmaz).

Her olay sıklığı için birkaç farklı gece üretir, report.build ile ODI'yi ve en düşük SpO2'yi hesaplar,
gerçek değerlerle karşılaştırır. Hareket anları normalden sık konur (R6 testi).

Kullanım: python tools/dogrulama_sentetik.py [dakika] [tohum_sayısı] [kaç_dakikada_bir_hareket]
"""
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "tools"))
from app import report  # noqa: E402
from sentetik_gece import make_night  # noqa: E402

RATES = [3, 12, 18, 35]


def run(minutes: int, seeds: int, motion_every_min: int) -> list:
    out = []
    for rate in RATES:
        for seed in range(seeds):
            t, red, ir, expected, truth = make_night(minutes, rate, 1000 + seed, motion_every_min)
            ms = (t * 1000).astype(np.int64)
            rows = np.column_stack((ms, red, ir))
            r = report.build(rows, 0, int(ms[-1]))
            s = r["summary"]
            true_odi = expected / (minutes / 60)
            out.append({
                "rate": rate, "seed": seed, "true_odi": true_odi, "odi": s["odi3"],
                "err_pct": 100 * (s["odi3"] - true_odi) / true_odi,
                "true_min": float(truth.min()), "min": s["min_spo2"],
                "max_drop": s.get("max_drop"), "valid_pct": s["valid_pct"],
                "level": r["risk"]["level"],
            })
    return out


def main() -> None:
    minutes = int(sys.argv[1]) if len(sys.argv) > 1 else 480
    seeds = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    motion = int(sys.argv[3]) if len(sys.argv) > 3 else 5
    res = run(minutes, seeds, motion)
    print(f"{minutes} dk geceler, oran başına {seeds} gece, her {motion} dk'da bir 5 sn hareket")
    print(f"{'oran':>4} {'gerçek':>7} {'bulunan':>8} {'hata%':>6} {'gerç.min':>8} {'min':>6} {'geçerli%':>8} seviye")
    for x in res:
        print(f"{x['rate']:>4} {x['true_odi']:>7.1f} {x['odi']:>8.1f} {x['err_pct']:>6.1f} "
              f"{x['true_min']:>8.1f} {x['min']:>6.1f} {x['valid_pct']:>8.1f} {x['level']}")
    errs = np.abs([x["err_pct"] for x in res])
    min_gap = [x["true_min"] - x["min"] for x in res]
    print(f"\nODI mutlak hata: ortalama {errs.mean():.1f}%, en büyük {errs.max():.1f}%")
    print(f"En düşük SpO2, gerçeğin altına en çok: {max(min_gap):.1f} puan; "
          f"%80 altında rapor edilen gece: {sum(x['min'] < 80 for x in res)}/{len(res)}")


if __name__ == "__main__":
    main()

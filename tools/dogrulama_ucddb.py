"""UCDDB (PhysioNet) gerçek PSG gecelerinde ODI algoritmasının doğrulaması.

UCDDB'de ham kırmızı/IR yok; hastane oksimetresinin SpO2 kanalı var. Bu yüzden cihazımızın
2–5. adımları (temizleme, bazal, desatürasyon, ODI) aynen bu kanala uygulanır ve sonuç,
uyku laboratuvarında puanlanan AHI ile karşılaştırılır.

Veri: data/ucddb/ (*.rec = EDF, subjects.csv = PSG AHI). İndirme: physionet.org/content/ucddb/1.0.0/
Kullanım: python tools/dogrulama_ucddb.py [odi_eşiği]
"""
import csv
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app import report  # noqa: E402

DATA = ROOT / "data" / "ucddb"


def read_edf_channel(path: Path, names=("SpO2", "SaO2", "SPO2", "Sat")) -> tuple:
    """Basit EDF okuyucu: adı verilenlerden biriyle başlayan kanalı fiziksel değerlere çevirip döndürür."""
    with open(path, "rb") as f:
        head = f.read(256)
        ns = int(head[252:256])
        n_rec = int(head[236:244])
        rec_dur = float(head[244:252])
        h = f.read(256 * ns)

        def field(off, width):
            return [h[off * ns + i * width: off * ns + (i + 1) * width].decode("latin-1").strip() for i in range(ns)]

        labels = field(0, 16)
        # alan sırası: label16 transducer80 dim8 pmin8 pmax8 dmin8 dmax8 prefilter80 nsamp8 reserved32
        off = 16 + 80 + 8
        pmin = [float(x) for x in field(off, 8)]
        pmax = [float(x) for x in field(off + 8, 8)]
        dmin = [float(x) for x in field(off + 16, 8)]
        dmax = [float(x) for x in field(off + 24, 8)]
        nsamp = [int(x) for x in field(off + 32 + 80, 8)]
        idx = next((i for i, lab in enumerate(labels) if any(lab.lower().startswith(n.lower()) for n in names)), None)
        if idx is None:
            raise ValueError(f"{path.name}: SpO2 kanalı yok ({labels})")
        data = np.frombuffer(f.read(), dtype="<i2")
    per_rec = sum(nsamp)
    n_rec = min(n_rec if n_rec > 0 else len(data) // per_rec, len(data) // per_rec)
    data = data[: n_rec * per_rec].reshape(n_rec, per_rec)
    start = sum(nsamp[:idx])
    dig = data[:, start:start + nsamp[idx]].reshape(-1).astype(float)
    gain = (pmax[idx] - pmin[idx]) / (dmax[idx] - dmin[idx])
    phys = pmin[idx] + (dig - dmin[idx]) * gain
    fs = nsamp[idx] / rec_dur
    return phys, fs, labels[idx]


def to_seconds(x: np.ndarray, fs: float) -> np.ndarray:
    """Saniyelik ortalama (cihazımızdaki saniyelik SpO2 ile aynı çözünürlük)."""
    k = int(round(fs))
    if k <= 1:
        return x.copy()
    n = len(x) // k
    return x[: n * k].reshape(n, k).mean(axis=1)


def metrics(rows: list, odi_cut: float, ahi_cut: float) -> dict:
    tp = sum(r["odi3"] >= odi_cut and r["ahi"] >= ahi_cut for r in rows)
    fn = sum(r["odi3"] < odi_cut and r["ahi"] >= ahi_cut for r in rows)
    tn = sum(r["odi3"] < odi_cut and r["ahi"] < ahi_cut for r in rows)
    fp = sum(r["odi3"] >= odi_cut and r["ahi"] < ahi_cut for r in rows)
    return {"tp": tp, "fn": fn, "tn": tn, "fp": fp,
            "sens": tp / (tp + fn) if tp + fn else float("nan"),
            "spec": tn / (tn + fp) if tn + fp else float("nan")}


def spearman(a, b) -> float:
    ra, rb = np.argsort(np.argsort(a)), np.argsort(np.argsort(b))
    return float(np.corrcoef(ra, rb)[0, 1])


def main() -> None:
    odi_cut = float(sys.argv[1]) if len(sys.argv) > 1 else 15.0
    subjects = {r["record"]: r for r in csv.DictReader(open(DATA / "subjects.csv"))}
    rows = []
    for rec in sorted(subjects):
        path = DATA / f"{rec}.rec"
        if not path.exists():
            print(f"{rec}: dosya yok, atlandı")
            continue
        x, fs, label = read_edf_channel(path)
        sec = to_seconds(x, fs)
        _, _, events, s = report.analyze(sec)
        ahi = float(subjects[rec]["ahi"])
        rows.append({"rec": rec, "ahi": ahi, "odi3": s["odi3"], "odi4": s["odi4"], "valid_h": s["valid_h"],
                     "fs": fs, "label": label, "level": report.risk_level(s["odi3"])[0]})

    print(f"{'kayıt':<9} {'AHI':>5} {'ODI3':>6} {'ODI4':>6} {'geçerli sa':>10} {'Hz':>4}  seviye")
    for r in rows:
        print(f"{r['rec']:<9} {r['ahi']:>5.0f} {r['odi3']:>6.1f} {r['odi4']:>6.1f} {r['valid_h']:>10.1f} {r['fs']:>4.0f}  {r['level']}")
    ahi = np.array([r["ahi"] for r in rows])
    odi = np.array([r["odi3"] for r in rows])
    print(f"\n{len(rows)} gece. Spearman korelasyonu (ODI3, AHI): {spearman(odi, ahi):.2f}")
    print(f"ODI3 − AHI: ortalama {np.mean(odi - ahi):.1f}, standart sapma {np.std(odi - ahi):.1f} olay/saat")
    for ahi_cut in (5, 15, 30):
        m = metrics(rows, ahi_cut if odi_cut == 15 else odi_cut, ahi_cut)
        print(f"AHI ≥ {ahi_cut:>2} için ODI3 ≥ {ahi_cut if odi_cut == 15 else odi_cut:>4.0f}: "
              f"duyarlılık {m['sens']:.0%} ({m['tp']}/{m['tp'] + m['fn']}), "
              f"özgüllük {m['spec']:.0%} ({m['tn']}/{m['tn'] + m['fp']})")
    same = sum(report.risk_level(r["odi3"])[0] == report.risk_level(r["ahi"])[0] for r in rows)
    print(f"Aynı risk kategorisi (ODI3 ile AHI'den): {same}/{len(rows)}")
    print("\nEşik taraması (AHI ≥ 15 hedefi):")
    for cut in (5, 7.5, 10, 12.5, 15):
        m = metrics(rows, cut, 15)
        print(f"  ODI3 ≥ {cut:>4}: duyarlılık {m['sens']:.0%}, özgüllük {m['spec']:.0%}")


if __name__ == "__main__":
    main()

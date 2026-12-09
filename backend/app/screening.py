"""STOP-BANG anketi, vücut kitle indeksi ve sensör sonucuyla birleşik değerlendirme.

STOP-BANG (Chung ve ark., 2008; 2016): 8 evet/hayır maddesi. 0-2 düşük, 3-4 orta, 5-8 yüksek risk;
ayrıca STOP maddelerinden en az 2'si + (erkek ya da VKİ > 35 ya da boyun > 40 cm) ise yüksek risk.
Eşikler ve soru metinleri biyomedikal ekip tarafından kaynaklardan doğrulanacak.
"""
from __future__ import annotations

from typing import Optional

# Kullanıcının cevapladığı dört madde (STOP)
QUESTIONS = {
    "snoring": "Yüksek sesle horluyor musun? (kapalı kapının arkasından duyulacak kadar)",
    "tired": "Gün içinde sık sık yorgun, bitkin ya da uykulu hissediyor musun?",
    "observed": "Uykunda nefesinin durduğunu ya da boğulur gibi olduğunu gören biri oldu mu?",
    "pressure": "Yüksek tansiyonun var mı ya da tansiyon ilacı kullanıyor musun?",
}
BMI_LIMIT, AGE_LIMIT, NECK_LIMIT = 35, 50, 40
HIGH_BP = (140, 90)


def bmi(profile: dict) -> Optional[float]:
    h, w = profile.get("height_cm"), profile.get("weight_kg")
    return round(w / (h / 100) ** 2, 1) if h and w else None


def stopbang(profile: dict, answers: dict) -> dict:
    """Profil (BANG) ve anket cevaplarından (STOP) puan. Eksik madde varsa `complete` False olur."""
    b, age, neck, sex = bmi(profile), profile.get("age"), profile.get("neck_cm"), profile.get("sex")
    items = [
        ("S", "Horlama", answers.get("snoring")),
        ("T", "Gündüz yorgunluk", answers.get("tired")),
        ("O", "Tanıklı solunum durması", answers.get("observed")),
        ("P", "Yüksek tansiyon", answers.get("pressure")),
        ("B", f"VKİ > {BMI_LIMIT}", None if b is None else b > BMI_LIMIT),
        ("A", f"Yaş > {AGE_LIMIT}", None if age is None else age > AGE_LIMIT),
        ("N", f"Boyun çevresi > {NECK_LIMIT} cm", None if neck is None else neck > NECK_LIMIT),
        ("G", "Erkek", None if sex is None else sex == "E"),
    ]
    score = sum(1 for _, _, v in items if v)
    stop = sum(1 for k, _, v in items[:4] if v)
    level = "yüksek" if score >= 5 else "orta" if score >= 3 else "düşük"
    if stop >= 2 and any(v for k, _, v in items if k in ("B", "N", "G")):
        level = "yüksek"
    missing = [label for _, label, v in items if v is None]
    return {
        "score": score, "level": level, "complete": not missing, "missing": missing,
        "items": [{"key": k, "label": label, "value": v} for k, label, v in items],
    }


def combined(odi_level: Optional[str], sb: dict, bp_sys: Optional[int], bp_dia: Optional[int],
             odi3: Optional[float] = None) -> dict:
    """Sensör (ODI) ve anket (STOP-BANG) sonucunu tek bir öneride birleştirir.
    ODI3 tarama eşiğini (report.REFER_ODI) geçerse ölçüm tek başına "önemli" sayılır."""
    from .report import REFER_ODI
    sb_level = sb["level"] if sb["complete"] else None
    over = odi3 is not None and odi3 >= REFER_ODI
    if odi_level in ("orta", "ağır") or over or (odi_level == "hafif" and sb_level == "yüksek"):
        level, text = "önemli", "Ölçüm ve anket birlikte değerlendirildiğinde uyku laboratuvarında inceleme için doktora görünmen önemle önerilir."
    elif odi_level == "hafif" or sb_level == "yüksek":
        level, text = "dikkat", "Bazı risk işaretleri var. Bir doktora danışman önerilir."
    else:
        level, text = "düşük", ("Ölçüm ve anket belirgin bir risk göstermiyor. Yine de yüksek sesle horlama, "
                                "gündüz uykululuk ya da uykuda nefes durması gibi şikâyetlerin varsa bir doktora danış.")
    notes = []
    if sb_level is None:
        notes.append("STOP-BANG anketi eksik; profilini ve anketi doldurursan değerlendirme daha güvenilir olur.")
    if bp_sys and bp_dia and (bp_sys >= HIGH_BP[0] or bp_dia >= HIGH_BP[1]):
        notes.append(f"Sabah tansiyonun yüksek ({bp_sys}/{bp_dia}). Uyku apnesi ile yüksek tansiyon sık birlikte görülür; doktoruna bunu da söyle.")
    return {"level": level, "text": text, "notes": notes}

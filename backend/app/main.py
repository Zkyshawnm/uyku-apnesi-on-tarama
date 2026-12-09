"""Uyku apnesi ön tarama sunucusu: ESP32'den gelen ham sinyali kaydeder, gece raporu üretir."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import shutil
import subprocess
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import List, Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import ppg, report, screening
from .db import SESSION_DAYS, Database

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("uyku")

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = Path(os.getenv("UYKU_DB", ROOT / "data" / "uyku.db"))
# ESP32'deki secrets.h içindeki CIHAZ_ANAHTARI ile aynı olmalı
DEVICE_KEY = os.getenv("UYKU_CIHAZ_ANAHTARI", "uyku-demo")
MAX_BATCH = 2000  # tek istekte en fazla örnek (cihaz bağlantı kopmasından sonra birikmişi yollarken)
ONLINE_S = 5      # son örnek bundan yeniyse cihaz bağlı sayılır
COOKIE = "oturum"
RAW_KEEP_H = int(os.getenv("UYKU_HAM_SAKLA_SAAT", "24"))  # kayda bağlı olmayan ham veri bu kadar saat tutulur
PURGE_EVERY_S = 3600

db = Database(DB_PATH)
caffeinate: Optional[subprocess.Popen] = None


def keep_awake(on: bool) -> None:
    """Kayıt sürerken Mac'in uykuya geçmesini engeller; sunucu kapanırsa kendiliğinden biter."""
    global caffeinate
    if on and caffeinate is None and shutil.which("caffeinate"):
        caffeinate = subprocess.Popen(["caffeinate", "-i", "-s", "-w", str(os.getpid())])
        log.info("Kayıt sürüyor: Mac'in uykuya geçmesi engellendi")
    elif not on and caffeinate is not None:
        caffeinate.terminate()
        caffeinate = None
        log.info("Kayıt bitti: uyku engeli kaldırıldı")


def purge_orphans() -> None:
    """Kayda bağlı olmayan ham veriyi RAW_KEEP_H saat sonra sil (canlı ekran ve test verisi saklanmaz)."""
    try:
        n = db.purge_orphan_samples(int(time.time() * 1000) - RAW_KEEP_H * 3_600_000)
        if n:
            log.info("Kayda bağlı olmayan %d ham örnek silindi (%d saatten eski)", n, RAW_KEEP_H)
    except Exception:  # temizlik sunucuyu asla durdurmasın
        log.exception("Ham veri temizliği başarısız")


async def _purge_loop() -> None:
    while True:
        await asyncio.to_thread(purge_orphans)
        await asyncio.sleep(PURGE_EVERY_S)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Sunucu kayıt sırasında yeniden başladıysa uyku engelini geri koy
    if db.active_recording():
        keep_awake(True)
    task = asyncio.create_task(_purge_loop())
    yield
    task.cancel()
    keep_awake(False)


app = FastAPI(title="Uyku Apnesi Ön Tarama", lifespan=lifespan)


# ── Hesap ve oturum ───────────────────────────────────────────────
def current_user(request: Request) -> dict:
    user_id = db.session_user(request.cookies.get(COOKIE, ""))
    user = db.user(user_id) if user_id else None
    if not user:
        raise HTTPException(status_code=401, detail="Giriş yapılmamış")
    return user


def _me(user: dict) -> dict:
    return {
        "id": user["id"], "email": user["email"], "name": user["name"],
        "profile": user["profile"], "bmi": screening.bmi(user["profile"]),
        "answers": user["stopbang"], "questions": screening.QUESTIONS,
        "stopbang": screening.stopbang(user["profile"], user["stopbang"]),
    }


def _login(response: Response, user_id: int) -> None:
    response.set_cookie(COOKIE, db.create_session(user_id), httponly=True, samesite="lax",
                        max_age=SESSION_DAYS * 86400)


class RegisterIn(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=120)
    password: str = Field(min_length=8, max_length=200)
    name: str = Field(min_length=2, max_length=80)
    consent: bool


class LoginIn(BaseModel):
    email: str
    password: str


@app.post("/api/register")
def register(body: RegisterIn, response: Response):
    if not body.consent:
        raise HTTPException(status_code=422, detail="Devam etmek için açık rıza onayı gerekir")
    user_id = db.add_user(body.email.strip().lower(), body.password, body.name.strip())
    if not user_id:
        raise HTTPException(status_code=409, detail="Bu e-posta ile zaten bir hesap var")
    _login(response, user_id)
    return _me(db.user(user_id))


@app.post("/api/login")
def login(body: LoginIn, response: Response):
    user_id = db.check_login(body.email.strip().lower(), body.password)
    if not user_id:
        raise HTTPException(status_code=401, detail="E-posta ya da şifre hatalı")
    _login(response, user_id)
    return _me(db.user(user_id))


@app.post("/api/logout")
def logout(request: Request, response: Response):
    db.delete_session(request.cookies.get(COOKIE, ""))
    response.delete_cookie(COOKIE)
    return {"ok": True}


@app.get("/api/me")
def me(user: dict = Depends(current_user)):
    return _me(user)


class ProfileIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    age: Optional[int] = Field(default=None, ge=18, le=120)
    sex: Optional[Literal["K", "E"]] = None
    height_cm: Optional[float] = Field(default=None, ge=100, le=230)
    weight_kg: Optional[float] = Field(default=None, ge=30, le=300)
    neck_cm: Optional[float] = Field(default=None, ge=20, le=70)


class StopbangIn(BaseModel):
    snoring: Optional[bool] = None
    tired: Optional[bool] = None
    observed: Optional[bool] = None
    pressure: Optional[bool] = None


@app.put("/api/profile")
def update_profile(body: ProfileIn, user: dict = Depends(current_user)):
    profile = body.model_dump(exclude={"name"})
    db.update_user(user["id"], body.name.strip(), profile)
    return _me(db.user(user["id"]))


@app.put("/api/stopbang")
def update_stopbang(body: StopbangIn, user: dict = Depends(current_user)):
    db.update_stopbang(user["id"], body.model_dump())
    return _me(db.user(user["id"]))


# ── Cihaz ─────────────────────────────────────────────────────────
class Batch(BaseModel):
    device: str = Field(min_length=1, max_length=40)
    # her örnek: [epoch_ms, red, ir]
    samples: List[List[int]] = Field(max_length=MAX_BATCH)


@app.post("/api/samples")
def receive(batch: Batch, x_cihaz_anahtari: str = Header(default="")):
    if not secrets.compare_digest(x_cihaz_anahtari, DEVICE_KEY):
        raise HTTPException(status_code=401, detail="Geçersiz cihaz anahtarı")
    if any(len(s) != 3 for s in batch.samples):
        raise HTTPException(status_code=422, detail="Her örnek [ts, red, ir] olmalı")
    added = db.insert_samples(batch.device, batch.samples)
    return {"ok": True, "added": added}


@app.get("/api/status")
def status(user: dict = Depends(current_user)):
    """Hangi cihazdan ne kadar veri geldi, son örnek ne zaman, parmak takılı mı."""
    now_ms = time.time() * 1000
    out = []
    for d in db.devices():
        last = db.last_sample(d["device"])
        out.append({
            **d,
            "minutes": round((d["last_ts"] - d["first_ts"]) / 60000, 1),
            "seconds_since_last": round((now_ms - d["last_ts"]) / 1000, 1),
            "finger": bool(last and last["ir"] > ppg.FINGER_IR),
        })
    return out


@app.get("/api/live")
def live(seconds: int = 8, user: dict = Depends(current_user)):
    """En son veri gönderen cihazın son birkaç saniyesinden canlı nabız ve SpO2."""
    last = db.latest_sample()
    active = db.active_recording()
    if active:
        active = {**active, "mine": active["user_id"] == user["id"]}
    if not last:
        return {"device": None, "recording": active}
    seconds = max(4, min(seconds, 30))
    rows = db.samples(last["device"], last["ts"] - seconds * 1000, last["ts"])
    empty = {"finger": False, "hr": None, "spo2": None, "wave": [], "quality": "none",
             "quality_text": ppg.QUALITY_TEXT["none"]}
    return {
        "device": last["device"],
        "seconds_since_last": round((time.time() * 1000 - last["ts"]) / 1000, 1),
        "recording": active,
        **(ppg.vitals([tuple(r) for r in rows]) or empty),
    }


# ── Gece kayıtları ────────────────────────────────────────────────
def _own_recording(rec_id: int, user: dict) -> dict:
    rec = db.recording(rec_id)
    # Başkasının kaydı da "bulunamadı" döner: varlığı bile belli olmasın
    if not rec or rec["user_id"] != user["id"]:
        raise HTTPException(status_code=404, detail="Kayıt bulunamadı")
    return rec


def _summary_row(rec: dict) -> dict:
    data = json.loads(rec["report"]) if rec["report"] else None
    return {
        "id": rec["id"], "device": rec["device"],
        "started_at": rec["started_at"], "ended_at": rec["ended_at"],
        "summary": data and data.get("summary"),
        "risk": data and data.get("risk"),
    }


def _compute(rec: dict) -> dict:
    rows = db.samples(rec["device"], rec["started_at"], rec["ended_at"])
    started = time.time()
    data = report.build([tuple(r) for r in rows], rec["started_at"], rec["ended_at"])
    log.info("Kayıt %s raporu %.1f sn'de hesaplandı (%d örnek)", rec["id"], time.time() - started, len(rows))
    db.save_report(rec["id"], json.dumps(data))
    return data


@app.post("/api/recordings/start")
def start_recording(user: dict = Depends(current_user)):
    active = db.active_recording()
    if active:
        detail = "Zaten süren bir kaydın var" if active["user_id"] == user["id"] else "Cihaz şu an başka biri için kayıtta"
        raise HTTPException(status_code=409, detail=detail)
    last = db.latest_sample()
    if not last or time.time() * 1000 - last["ts"] > ONLINE_S * 1000:
        raise HTTPException(status_code=409, detail="Cihazdan veri gelmiyor. ESP32 açık ve Wi-Fi'ye bağlı mı?")
    rec_id = db.start_recording(last["device"], int(time.time() * 1000), user["id"])
    keep_awake(True)
    log.info("Kayıt %s başladı (kullanıcı %s, %s)", rec_id, user["id"], last["device"])
    return db.recording(rec_id)


@app.post("/api/recordings/{rec_id}/stop")
def stop_recording(rec_id: int, user: dict = Depends(current_user)):
    rec = _own_recording(rec_id, user)
    if rec["ended_at"] is None:
        db.stop_recording(rec_id, int(time.time() * 1000))
        keep_awake(False)
    _compute(db.recording(rec_id))
    return _summary_row(db.recording(rec_id))


@app.get("/api/recordings")
def recordings(user: dict = Depends(current_user)):
    return [_summary_row(r) for r in db.recordings(user["id"])]


@app.get("/api/recordings/{rec_id}/report")
def recording_report(rec_id: int, yenile: bool = False, user: dict = Depends(current_user)):
    rec = _own_recording(rec_id, user)
    if rec["ended_at"] is None:
        raise HTTPException(status_code=409, detail="Kayıt hâlâ sürüyor")
    data = _compute(rec) if yenile or not rec["report"] else json.loads(rec["report"])
    sb = screening.stopbang(user["profile"], user["stopbang"])
    odi_level = data.get("risk", {}).get("level") if data.get("summary") else None
    return {
        **_summary_row(rec), **data,
        "person": {"name": user["name"], **user["profile"], "bmi": screening.bmi(user["profile"])},
        "stopbang": sb,
        "bp": {"sys": rec["bp_sys"], "dia": rec["bp_dia"]},
        "notes": {"tags": json.loads(rec["tags"] or "[]"), "note": rec["note"] or ""},
        "combined": screening.combined(odi_level, sb, rec["bp_sys"], rec["bp_dia"],
                                       (data.get("summary") or {}).get("odi3")),
    }


class BloodPressureIn(BaseModel):
    sys: Optional[int] = Field(default=None, ge=60, le=260)
    dia: Optional[int] = Field(default=None, ge=30, le=160)


@app.put("/api/recordings/{rec_id}/bp")
def save_blood_pressure(rec_id: int, body: BloodPressureIn, user: dict = Depends(current_user)):
    _own_recording(rec_id, user)
    db.save_bp(rec_id, body.sys, body.dia)
    return {"ok": True}


class NotesIn(BaseModel):
    tags: List[str] = Field(default_factory=list, max_length=12)
    note: str = Field(default="", max_length=500)


@app.put("/api/recordings/{rec_id}/notes")
def save_notes(rec_id: int, body: NotesIn, user: dict = Depends(current_user)):
    """Sabah notu: uyku etiketleri (sırtüstü, burun tıkalı...) ve kısa serbest not; doktor çıktısına girer."""
    _own_recording(rec_id, user)
    tags = [t.strip()[:40] for t in body.tags if t.strip()]
    db.save_notes(rec_id, tags, body.note.strip())
    return {"ok": True}


@app.get("/api/recordings/{rec_id}/events.csv")
def events_csv(rec_id: int, user: dict = Depends(current_user)):
    """Desatürasyon olayları, Excel'in Türkçe ayarıyla açılacak biçimde (; ayraç, virgüllü ondalık)."""
    rec = _own_recording(rec_id, user)
    if rec["ended_at"] is None:
        raise HTTPException(status_code=409, detail="Kayıt hâlâ sürüyor")
    data = json.loads(rec["report"]) if rec["report"] else _compute(rec)
    start = data["start_ms"] / 1000
    dec = lambda v: f"{v:.1f}".replace(".", ",")
    lines = ["başlangıç;bitiş;süre (sn);bazal SpO2 (%);en düşük SpO2 (%);düşüş (puan)"]
    for e in data.get("events", []):
        t0 = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(start + e["start"]))
        t1 = time.strftime("%H:%M:%S", time.localtime(start + e["end"]))
        lines.append(f"{t0};{t1};{e['end'] - e['start']};{dec(e['nadir'] + e['drop'])};{dec(e['nadir'])};{dec(e['drop'])}")
    if len(lines) == 1:
        lines.append("Bu gecede desatürasyon olayı bulunmadı;;;;;")
    day = time.strftime("%Y-%m-%d", time.localtime(start))
    return Response("\ufeff" + "\r\n".join(lines) + "\r\n", media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="olaylar-{day}.csv"'})


# ── Nefes tutma testi (R5: gerçek bir desatürasyonun algılanması) ──────────
class BreathTestIn(BaseModel):
    baseline: float = Field(ge=50, le=105)
    nadir: float = Field(ge=50, le=105)
    hold_s: int = Field(ge=0, le=90)
    series: List[List[float]] = Field(default_factory=list, max_length=400)


@app.post("/api/breath-tests")
def add_breath_test(body: BreathTestIn, user: dict = Depends(current_user)):
    drop = round(body.baseline - body.nadir, 1)
    test_id = db.add_breath_test(user["id"], int(time.time() * 1000), round(body.baseline, 1), round(body.nadir, 1),
                                 drop, body.hold_s, [[round(t, 1), round(v, 1)] for t, v in body.series])
    return {"id": test_id, "drop": drop}


@app.get("/api/breath-tests")
def list_breath_tests(user: dict = Depends(current_user)):
    return [{**{k: t[k] for k in ("id", "ts", "baseline", "nadir", "hold_s")}, "drop": t["drop_pts"]}
            for t in db.breath_tests(user["id"])]


@app.delete("/api/breath-tests/{test_id}")
def delete_breath_test(test_id: int, user: dict = Depends(current_user)):
    if not db.delete_breath_test(user["id"], test_id):
        raise HTTPException(status_code=404, detail="Test bulunamadı")
    return {"ok": True}


@app.delete("/api/recordings/{rec_id}")
def delete_recording(rec_id: int, user: dict = Depends(current_user)):
    rec = _own_recording(rec_id, user)
    if rec["ended_at"] is None:
        keep_awake(False)
    db.delete_recording(rec_id)
    log.info("Kayıt %s ve ham verisi silindi (kullanıcı %s)", rec_id, user["id"])
    return {"ok": True}


# ── KVKK: verilerimi indir, hesabımı sil ─────────────────────────
@app.get("/api/account/export")
def export_account(user: dict = Depends(current_user)):
    recs = []
    for r in db.recordings(user["id"]):
        recs.append({
            "id": r["id"], "device": r["device"], "started_at": r["started_at"], "ended_at": r["ended_at"],
            "bp": {"sys": r["bp_sys"], "dia": r["bp_dia"]},
            "notes": {"tags": json.loads(r["tags"] or "[]"), "note": r["note"] or ""},
            "report": json.loads(r["report"]) if r["report"] else None,
        })
    full = db.user(user["id"])
    data = {
        "exported_at": int(time.time() * 1000),
        "account": {"email": full["email"], "name": full["name"], "consent_at": full["consent_at"]},
        "profile": full["profile"],
        "stopbang_answers": full["stopbang"],
        "recordings": recs,
        "breath_tests": [{**{k: t[k] for k in ("ts", "baseline", "nadir", "hold_s")}, "drop": t["drop_pts"],
                          "series": json.loads(t["series"] or "[]")} for t in db.breath_tests(user["id"])],
    }
    return JSONResponse(data, headers={"Content-Disposition": 'attachment; filename="uyku-verilerim.json"'})


class DeleteAccountIn(BaseModel):
    password: str


@app.delete("/api/account")
def delete_account(body: DeleteAccountIn, response: Response, user: dict = Depends(current_user)):
    if not db.check_login(user["email"], body.password):
        raise HTTPException(status_code=403, detail="Şifre hatalı")
    active = db.active_recording()
    if active and active["user_id"] == user["id"]:
        keep_awake(False)
    db.delete_user(user["id"])
    response.delete_cookie(COOKIE)
    log.info("Hesap %s ve tüm verisi silindi", user["id"])
    return {"ok": True}


@app.middleware("http")
async def no_stale_frontend(request: Request, call_next):
    """Tarayıcı arayüz dosyalarını her açılışta sunucuya sorsun: eski CSS/JS ile sayfa bozulmasın."""
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


# Arayüzü aynı sunucudan servis et (en sonda olmalı, /api'yi gölgelemesin)
app.mount("/", StaticFiles(directory=ROOT / "frontend", html=True), name="frontend")

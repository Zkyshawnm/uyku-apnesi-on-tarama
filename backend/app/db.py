"""SQLite: kullanıcılar, cihazdan gelen ham sensör örnekleri, gece kayıtları."""
from __future__ import annotations

import hashlib
import json
import secrets
import sqlite3
import threading
import time
from pathlib import Path
from typing import List, Optional

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY,
    email      TEXT UNIQUE NOT NULL,
    name       TEXT NOT NULL,
    salt       TEXT NOT NULL,
    pw_hash    TEXT NOT NULL,
    consent_at INTEGER NOT NULL,  -- KVKK açık rıza zamanı, epoch milisaniye
    profile    TEXT,              -- JSON: yaş, cinsiyet, boy, kilo, boyun çevresi
    stopbang   TEXT               -- JSON: anketin evet/hayır cevapları
);
CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS samples (
    device TEXT    NOT NULL,
    ts     INTEGER NOT NULL,  -- epoch milisaniye
    red    INTEGER NOT NULL,
    ir     INTEGER NOT NULL,
    PRIMARY KEY (device, ts)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_samples_ts ON samples(ts);
CREATE TABLE IF NOT EXISTS recordings (
    id         INTEGER PRIMARY KEY,
    device     TEXT    NOT NULL,
    started_at INTEGER NOT NULL,  -- epoch milisaniye
    ended_at   INTEGER,
    report     TEXT              -- JSON, kayıt bitince hesaplanır
);
CREATE TABLE IF NOT EXISTS breath_tests (
    id       INTEGER PRIMARY KEY,
    user_id  INTEGER NOT NULL,
    ts       INTEGER NOT NULL,  -- epoch milisaniye
    baseline REAL,              -- nefes tutmadan önceki seviye (SpO2)
    nadir    REAL,              -- tutma ve toparlanmadaki en düşük değer
    drop_pts REAL,              -- baseline - nadir (puan)
    hold_s   INTEGER,           -- nefesin tutulduğu süre
    series   TEXT               -- JSON: [[saniye, spo2], ...]
);
"""

# Eski veritabanlarına sonradan eklenen sütunlar: (tablo, ad, tip)
MIGRATIONS = [
    ("recordings", "user_id", "INTEGER"),
    ("recordings", "bp_sys", "INTEGER"),  # sabah ölçülen tansiyon (isteğe bağlı)
    ("recordings", "bp_dia", "INTEGER"),
    ("recordings", "tags", "TEXT"),   # JSON liste: sabah seçilen uyku etiketleri
    ("recordings", "note", "TEXT"),   # sabah notu (kısa serbest metin)
]
SESSION_DAYS = 30


def hash_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 200_000).hex()


class Database:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        # timeout: başka bir süreç yazarken hata vermek yerine 30 sn bekle
        self.conn = sqlite3.connect(str(path), check_same_thread=False, timeout=30)
        self.conn.row_factory = sqlite3.Row
        # WAL: rapor okunurken de cihazdan gelen örnekler yazılabilsin
        self.conn.execute("PRAGMA journal_mode=WAL")
        # Bağlantı FastAPI'nin thread havuzundan kullanılıyor.
        self.lock = threading.Lock()
        self.conn.executescript(SCHEMA)
        self._migrate()

    def _migrate(self) -> None:
        for table, name, kind in MIGRATIONS:
            existing = {r["name"] for r in self.conn.execute(f"PRAGMA table_info({table})")}
            if name not in existing:
                self.conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {kind}")
        self.conn.commit()

    def _one(self, sql: str, args: tuple = ()) -> Optional[dict]:
        with self.lock:
            row = self.conn.execute(sql, args).fetchone()
        return dict(row) if row else None

    def _all(self, sql: str, args: tuple = ()) -> List[dict]:
        with self.lock:
            return [dict(r) for r in self.conn.execute(sql, args).fetchall()]

    def _exec(self, sql: str, args: tuple = ()) -> int:
        with self.lock, self.conn:
            return self.conn.execute(sql, args).lastrowid

    # ── Kullanıcılar ve oturumlar ─────────────────────────────────
    def add_user(self, email: str, password: str, name: str) -> Optional[int]:
        salt = secrets.token_hex(16)
        try:
            return self._exec(
                "INSERT INTO users (email, name, salt, pw_hash, consent_at) VALUES (?, ?, ?, ?, ?)",
                (email, name, salt, hash_password(password, salt), int(time.time() * 1000)),
            )
        except sqlite3.IntegrityError:
            return None  # bu e-posta zaten kayıtlı

    def check_login(self, email: str, password: str) -> Optional[int]:
        row = self._one("SELECT id, salt, pw_hash FROM users WHERE email = ?", (email,))
        if not row or not secrets.compare_digest(row["pw_hash"], hash_password(password, row["salt"])):
            return None
        return row["id"]

    def user(self, user_id: int) -> Optional[dict]:
        row = self._one("SELECT id, email, name, consent_at, profile, stopbang FROM users WHERE id = ?", (user_id,))
        if row:
            row["profile"] = json.loads(row["profile"]) if row["profile"] else {}
            row["stopbang"] = json.loads(row["stopbang"]) if row["stopbang"] else {}
        return row

    def update_user(self, user_id: int, name: str, profile: dict) -> None:
        self._exec("UPDATE users SET name = ?, profile = ? WHERE id = ?", (name, json.dumps(profile), user_id))

    def update_stopbang(self, user_id: int, answers: dict) -> None:
        self._exec("UPDATE users SET stopbang = ? WHERE id = ?", (json.dumps(answers), user_id))

    def create_session(self, user_id: int) -> str:
        token = secrets.token_urlsafe(32)
        self._exec("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
                   (token, user_id, int(time.time() * 1000)))
        return token

    def session_user(self, token: str) -> Optional[int]:
        min_created = int((time.time() - SESSION_DAYS * 86400) * 1000)
        row = self._one("SELECT user_id FROM sessions WHERE token = ? AND created_at > ?", (token, min_created))
        return row["user_id"] if row else None

    def delete_session(self, token: str) -> None:
        self._exec("DELETE FROM sessions WHERE token = ?", (token,))

    # ── Ham örnekler ──────────────────────────────────────────────
    def insert_samples(self, device: str, rows: List[List[int]]) -> int:
        # Cihaz, cevabı alamadığı bir paketi tekrar gönderebilir: aynı zaman damgası yok sayılır.
        with self.lock, self.conn:
            before = self.conn.total_changes
            self.conn.executemany(
                "INSERT OR IGNORE INTO samples (device, ts, red, ir) VALUES (?, ?, ?, ?)",
                ((device, ts, red, ir) for ts, red, ir in rows),
            )
            return self.conn.total_changes - before

    def devices(self) -> List[dict]:
        return self._all(
            "SELECT device, COUNT(*) AS count, MIN(ts) AS first_ts, MAX(ts) AS last_ts FROM samples GROUP BY device"
        )

    def latest_sample(self) -> Optional[dict]:
        """Herhangi bir cihazdan gelen en son örnek."""
        return self._one("SELECT * FROM samples ORDER BY ts DESC LIMIT 1")

    def last_sample(self, device: str) -> Optional[dict]:
        return self._one("SELECT * FROM samples WHERE device = ? ORDER BY ts DESC LIMIT 1", (device,))

    def samples(self, device: str, start_ts: int, end_ts: int) -> List[tuple]:
        with self.lock:
            return self.conn.execute(
                "SELECT ts, red, ir FROM samples WHERE device = ? AND ts BETWEEN ? AND ? ORDER BY ts",
                (device, start_ts, end_ts),
            ).fetchall()

    # ── Gece kayıtları ────────────────────────────────────────────
    def start_recording(self, device: str, ts: int, user_id: Optional[int] = None) -> int:
        return self._exec("INSERT INTO recordings (device, started_at, user_id) VALUES (?, ?, ?)",
                          (device, ts, user_id))

    def stop_recording(self, rec_id: int, ts: int) -> None:
        self._exec("UPDATE recordings SET ended_at = ? WHERE id = ? AND ended_at IS NULL", (ts, rec_id))

    def save_report(self, rec_id: int, report_json: str) -> None:
        self._exec("UPDATE recordings SET report = ? WHERE id = ?", (report_json, rec_id))

    def save_bp(self, rec_id: int, sys_: Optional[int], dia: Optional[int]) -> None:
        self._exec("UPDATE recordings SET bp_sys = ?, bp_dia = ? WHERE id = ?", (sys_, dia, rec_id))

    def save_notes(self, rec_id: int, tags: List[str], note: str) -> None:
        self._exec("UPDATE recordings SET tags = ?, note = ? WHERE id = ?", (json.dumps(tags, ensure_ascii=False), note, rec_id))

    # ── Nefes tutma testi (R5) ──
    def add_breath_test(self, user_id: int, ts: int, baseline: float, nadir: float, drop: float,
                        hold_s: int, series: list) -> int:
        with self.lock, self.conn:
            cur = self.conn.execute(
                "INSERT INTO breath_tests (user_id, ts, baseline, nadir, drop_pts, hold_s, series) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (user_id, ts, baseline, nadir, drop, hold_s, json.dumps(series)))
            return cur.lastrowid

    def breath_tests(self, user_id: int) -> List[dict]:
        return self._all("SELECT id, ts, baseline, nadir, drop_pts, hold_s, series FROM breath_tests WHERE user_id = ? ORDER BY ts DESC", (user_id,))

    def delete_breath_test(self, user_id: int, test_id: int) -> int:
        with self.lock, self.conn:
            return self.conn.execute("DELETE FROM breath_tests WHERE id = ? AND user_id = ?", (test_id, user_id)).rowcount

    def active_recording(self) -> Optional[dict]:
        return self._one(
            "SELECT id, device, started_at, user_id FROM recordings WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1"
        )

    def recording(self, rec_id: int) -> Optional[dict]:
        return self._one("SELECT * FROM recordings WHERE id = ?", (rec_id,))

    def recordings(self, user_id: int) -> List[dict]:
        return self._all("SELECT * FROM recordings WHERE user_id = ? ORDER BY started_at DESC", (user_id,))

    def delete_recording(self, rec_id: int) -> None:
        """Kaydı ve o kaydın zaman aralığındaki ham örnekleri siler."""
        rec = self.recording(rec_id)
        if not rec:
            return
        with self.lock, self.conn:
            self.conn.execute("DELETE FROM samples WHERE device = ? AND ts BETWEEN ? AND ?",
                              (rec["device"], rec["started_at"], rec["ended_at"] or int(time.time() * 1000)))
            self.conn.execute("DELETE FROM recordings WHERE id = ?", (rec_id,))

    def purge_orphan_samples(self, older_than_ms: int) -> int:
        """KVKK / veri azaltma: hiçbir gece kaydına ait olmayan (canlı ekran, test) ve verilen zamandan
        eski ham örnekleri siler. Süren bir kaydın örneklerine dokunmaz. Silinen satır sayısını döndürür."""
        with self.lock, self.conn:
            cur = self.conn.execute(
                """DELETE FROM samples WHERE ts < ? AND NOT EXISTS (
                       SELECT 1 FROM recordings r WHERE r.device = samples.device
                       AND samples.ts BETWEEN r.started_at AND COALESCE(r.ended_at, 9223372036854775807))""",
                (older_than_ms,))
            return cur.rowcount

    def delete_user(self, user_id: int) -> None:
        """KVKK: kullanıcının hesabı, oturumları, kayıtları ve kayıtlarındaki ham veri."""
        for rec in self.recordings(user_id):
            self.delete_recording(rec["id"])
        with self.lock, self.conn:
            self.conn.execute("DELETE FROM breath_tests WHERE user_id = ?", (user_id,))
            self.conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
            self.conn.execute("DELETE FROM users WHERE id = ?", (user_id,))

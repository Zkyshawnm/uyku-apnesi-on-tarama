#!/usr/bin/env bash
# Kullanım: ./run.sh        ->  http://localhost:8003  (gece kaydı için)
#           DEV=1 ./run.sh  ->  kod değişince sunucu kendini yeniden başlatır (geliştirirken)
# 0.0.0.0: ESP32'nin ev ağından ulaşabilmesi için tüm ağ arayüzlerinde dinler.
set -e
cd "$(dirname "$0")"
if [ ! -d .venv ]; then
  python3 -m venv .venv
  .venv/bin/pip install -q -r backend/requirements.txt pyserial
fi
cd backend
RELOAD=""
[ -n "$DEV" ] && RELOAD="--reload"
exec ../.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8003}" $RELOAD

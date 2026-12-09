"""ESP32'yi yeniden başlatıp seri çıktıyı belirli bir süre okur. Kullanım: python serial_read.py [saniye]"""
import sys
import time

import serial

PORT = "/dev/cu.usbserial-0001"
seconds = float(sys.argv[1]) if len(sys.argv) > 1 else 10

with serial.Serial(PORT, 115200, timeout=0.5) as s:
    # RTS ile EN pinini çekip bırakmak kartı yeniden başlatır
    s.dtr = False
    s.rts = True
    time.sleep(0.1)
    s.rts = False
    s.reset_input_buffer()  # yeniden başlatmadan önce birikmiş eski satırları at
    end = time.time() + seconds
    while time.time() < end:
        line = s.readline().decode("utf-8", errors="replace").strip()
        if line:
            print(line, flush=True)

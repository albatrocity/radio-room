#!/usr/bin/env python3
"""Spike S7: 48 kHz 24-bit stereo CAF whose data size is "until end of file", so a killed recorder needs no repair.
  caf_recorder.py <file> <seconds> <speed>"""
import math, os, struct, sys, time
path, seconds, speed = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
RATE = 48000
block = b"".join(struct.pack(">i", int(0.1 * 2**31 * math.sin(2 * math.pi * 440 * i / RATE)))[:3] * 2 for i in range(RATE // 10 * 6 // 6))
f = open(path, "wb", buffering=0)
f.write(b"caff" + struct.pack(">HH", 1, 0))
f.write(b"desc" + struct.pack(">q", 32) + struct.pack(">d4sIIIII", RATE, b"lpcm", 0, 6, 1, 2, 24))
f.write(b"data" + struct.pack(">q", -1) + struct.pack(">I", 0))
start = time.monotonic()
for n in range(int(seconds * 10)):
    try: f.write(block)
    except OSError as e: print("stopped cleanly:", e.strerror, f"after {n / 10:.1f} s of audio", flush=True); break
    if n % 20 == 0: os.fsync(f.fileno())
    print(f"wrote {(n + 1) / 10:.1f}", file=sys.stderr, flush=True)
    time.sleep(max(0, start + (n + 1) / 10 / speed - time.monotonic()))

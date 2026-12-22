#!/usr/bin/env python3
"""Local stand-in for a DNAS 2 server's Shoutcast 1 source port. Script of faults: closes, refuses, stalls.
  fake_dnas.py <port> <password> <out-dir> [stall]   (stall: only a long stall, on the first connection)
macOS buffers about 10 s of audio for a local receiver, so the stall lasts 25 s."""
import json, socket, sys, threading, time
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse
BASE, PASSWORD, OUT = int(sys.argv[1]), sys.argv[2], sys.argv[3]
STALL_ONLY = sys.argv[4:] == ["stall"]
t0 = time.monotonic()
def log(e, **k): print(json.dumps({"server": round(time.monotonic() - t0, 2), "event": e, **k}), flush=True)
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        q = parse_qs(urlparse(self.path).query); good = q.get("pass") == [PASSWORD]
        log("title", ok=good, song=q.get("song")); self.send_response(200 if good else 401); self.end_headers()
threading.Thread(target=HTTPServer(("127.0.0.1", BASE), H).serve_forever, daemon=True).start()
def listen():
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 32768); s.bind(("127.0.0.1", BASE + 1)); s.listen(1); return s
srv = listen(); n = 0
while True:
    c, _ = srv.accept(); n += 1; f = c.makefile("rb")
    pw = f.readline().decode().strip()
    if pw != PASSWORD: log("bad-password"); c.sendall(b"Invalid password\r\n"); c.close(); continue
    c.sendall(b"OK2\r\nicy-caps:11\r\n\r\n")
    while f.readline().strip(): pass
    start = time.monotonic(); total = first = 0
    with open(f"{OUT}/conn{n}.mp3", "wb") as o:
        while True:
            b = f.read1(4096)
            if not b: break
            o.write(b); total += len(b); e = time.monotonic() - start
            if e < 1: first = total
            if n == 1 and e > 6 and not STALL_ONLY: log("fault", kind="close, then refuse for 5 s"); srv.close(); c.shutdown(socket.SHUT_RDWR); time.sleep(5); srv = listen(); break
            if n == (1 if STALL_ONLY else 2) and e > 3: log("fault", kind="stall: stop reading"); time.sleep(25); break
    log("connection-ended", conn=n, seconds=round(time.monotonic() - start, 1), kbps=round(total * 8 / 1000 / max(time.monotonic() - start, .1)), firstSecondKB=first // 1024)
    try: c.shutdown(socket.SHUT_RDWR)
    except OSError: pass
    f.close(); c.close()

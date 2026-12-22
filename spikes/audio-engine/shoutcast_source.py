#!/usr/bin/env python3
"""Spike S4: Shoutcast 1 source protocol against a DNAS 2 server, with titles and reconnect.

Password comes from $SHOUTCAST_PASSWORD (and optional $SHOUTCAST_USER). Neither is ever printed.
  shoutcast_source.py --host H --port BASEPORT --seconds 20 [--title "a|b"] [--drop-at 8 --offline 5]
Audio goes to BASEPORT+1; titles go to BASEPORT over HTTP.
"""
import argparse, array, collections, json, math, os, random, socket, struct, subprocess, threading, time, urllib.parse, urllib.request

p = argparse.ArgumentParser()
p.add_argument("--host", required=True); p.add_argument("--port", type=int, required=True)
p.add_argument("--sid", default="1"); p.add_argument("--ffmpeg", required=True)
p.add_argument("--seconds", type=float, default=20); p.add_argument("--title", default="")
p.add_argument("--drop-at", type=float, default=0); p.add_argument("--offline", type=float, default=0)
p.add_argument("--max-auth-failures", type=int, default=1)
a = p.parse_args()
secret = os.environ["SHOUTCAST_PASSWORD"]; user = os.environ.get("SHOUTCAST_USER", "")
auth = f"{user}:{secret}" if user else secret
t0 = time.monotonic()
def log(event, **k): print(json.dumps({"t": round(time.monotonic() - t0, 2), "event": event, **k}), flush=True)

# MP3, 256 kbps target, variable, stereo: what Audio Hijack sends today.
# The engine will feed raw floats on stdin, so this does too: one second of a soft pulsing tone plus faint noise (so the bitrate is realistic), looped in real time.
RATE = 48000
second = array.array("f")
for i in range(RATE):
    v = 0.05 * (1 + math.sin(2 * math.pi * i / RATE)) * math.sin(2 * math.pi * 440 * i / RATE)
    second.extend((v + random.gauss(0, 0.004), v + random.gauss(0, 0.004)))
second = second.tobytes(); BLOCK = len(second) // 50
enc = subprocess.Popen([a.ffmpeg, "-loglevel", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "pipe:0",
    "-c:a", "libmp3lame", "-abr", "1", "-b:a", "256k", "-write_xing", "0", "-id3v2_version", "0", "-flush_packets", "1",
    "-f", "mp3", "pipe:1"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
def feed():
    start, n = time.monotonic(), 0
    while not stop:
        off = n % 50 * BLOCK
        try: enc.stdin.write(second[off:off + BLOCK]); enc.stdin.flush()
        except (BrokenPipeError, ValueError): return
        n += 1; time.sleep(max(0, start + n / 50 - time.monotonic()))
MAX_SECONDS = 1.0
queue, cond, dropped, stop = collections.deque(), threading.Condition(), 0, False
def pump():
    global dropped
    while not stop:
        b = os.read(enc.stdout.fileno(), 4096)
        if not b: return
        now = time.monotonic()
        with cond:
            queue.append((now, b))
            while now - queue[0][0] > MAX_SECONDS: queue.popleft(); dropped += 1
            cond.notify()
threading.Thread(target=pump, daemon=True).start()
threading.Thread(target=feed, daemon=True).start()

class AuthError(Exception): pass
def connect():
    s = socket.create_connection((a.host, a.port + 1), timeout=4)
    s.settimeout(4); s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 64 * 1024)
    s.sendall((auth + "\r\n").encode())
    r = b""
    while b"\r\n" not in r and b"\n" not in r:
        c = s.recv(512)
        if not c: break
        r += c
    line = r.decode("latin1").strip().splitlines()
    log("server-reply", line=line[:3])
    if not line: raise ConnectionError("closed without a reply")
    if not line[0].startswith("OK"): raise AuthError(line[0])
    s.sendall(b"icy-name:Listening Room test\r\nicy-genre:Test\r\nicy-url:\r\nicy-pub:0\r\nicy-br:256\r\ncontent-type:audio/mpeg\r\n\r\n")
    return s
def send_title(song):
    # Shoutcast puts the password in the query string, so errors are logged by type only.
    q = urllib.parse.urlencode({"sid": a.sid, "mode": "updinfo", "pass": auth, "song": song}, quote_via=urllib.parse.quote)
    try:
        req = urllib.request.Request(f"http://{a.host}:{a.port}/admin.cgi?{q}", headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=4) as r: log("title", song=song, status=r.status)
    except Exception as e: log("title-failed", song=song, error=type(e).__name__, code=getattr(e, "code", None))

SO_NWRITE = 0x1024  # macOS: bytes accepted by send() but not yet acknowledged
stuck_since = None
sock, sent, fails, wait, lost_at, retry_at, blocked_until = None, 0, 0, 1.0, None, 0.0, 0.0
titles = [t for t in a.title.split("|") if t]; title_i, next_title, did_drop = 0, None, False
while time.monotonic() - t0 < a.seconds:
    now = time.monotonic()
    if sock is None:
        if now < max(retry_at, blocked_until): time.sleep(0.02); continue
        try:
            sock = connect(); wait = 1.0
            log("connected", reconnectSeconds=round(time.monotonic() - lost_at, 2) if lost_at else None, chunksDropped=dropped)
            next_title = time.monotonic() + 1.5
        except AuthError as e:
            fails += 1; log("refused", reason=str(e))
            if fails >= a.max_auth_failures: break
            retry_at = now + wait
        except OSError as e:
            log("connect-failed", error=type(e).__name__); retry_at = time.monotonic() + wait; wait = min(wait * 1.5, 2 if now - (lost_at or now) < 60 else 10)
        continue
    if a.drop_at and not did_drop and now - t0 > a.drop_at:
        did_drop = True; sock.close(); sock = None; lost_at = now; blocked_until = now + a.offline; log("simulated-drop"); continue
    if next_title and now > next_title and titles:
        threading.Thread(target=send_title, args=(titles[title_i % len(titles)],)).start(); title_i += 1; next_title = now + 6
    with cond:
        if not queue: cond.wait(0.1)
        item = queue.popleft() if queue else None
    # A stalled server does not fail a write for a long time: the kernel queues it. Watch the queue instead.
    if sock.getsockopt(socket.SOL_SOCKET, SO_NWRITE) > 48 * 1024: stuck_since = stuck_since or now
    else: stuck_since = None
    if stuck_since and now - stuck_since > 2:
        log("lost", error="server stopped reading"); stuck_since = None
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))  # discard what is queued
        sock.close(); sock = None; lost_at = now; retry_at = now; continue
    if item:
        try: sock.sendall(item[1]); sent += len(item[1])
        except OSError as e:
            log("lost", error=type(e).__name__); sock.close(); sock = None; lost_at = time.monotonic(); retry_at = lost_at
stop = True
if sock: sock.close()
enc.kill(); log("done", bytesSent=sent, chunksDropped=dropped)

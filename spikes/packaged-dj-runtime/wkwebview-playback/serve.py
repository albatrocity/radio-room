#!/usr/bin/env python3
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

ROOT = Path("/tmp/lr-wkwebview-spike/static")
PORT = 18770


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        if self.path.split("?", 1)[0].endswith("spotify.html"):
            self.send_header("Permissions-Policy", "encrypted-media=*, autoplay=*")
        super().end_headers()

    def log_message(self, fmt, *args):
        Path("/tmp/lr-wkwebview-spike/out/http.log").open("a").write(fmt % args + "\n")


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()

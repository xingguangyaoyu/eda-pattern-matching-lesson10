"""Local static server with HTTP Range support (needed for audio seeking).

python -m http.server does not answer Range requests, so Chromium cannot seek
inside the narration m4a (seekable stays empty). Use this server instead:

    python -X utf8 serve.py [port]     # default port 8123
"""
import functools
import os
import re
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class RangeHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        # Local authoring must not show a stale entry page after rebuilding.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            return super().send_head()
        try:
            f = open(path, "rb")
        except OSError:
            return super().send_head()
        try:
            fs = os.fstat(f.fileno())
            size = fs.st_size
            m = re.match(r"bytes=(\d*)-(\d*)$", self.headers.get("Range", "") or "")
            if not m:
                self.send_response(200)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(size))
                self.send_header("Content-Type", self.guess_type(path))
                self.send_header("Last-Modified", self.date_time_string(fs.st_mtime))
                self.end_headers()
                return f
            start = int(m.group(1) or 0)
            end = int(m.group(2) or size - 1)
            end = min(end, size - 1)
            if start > end or start >= size:
                self.send_error(416, "Requested Range Not Satisfiable")
                f.close()
                return None
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Content-Type", self.guess_type(path))
            self.end_headers()
            f.seek(start)
            n = end - start + 1

            class _RangeFile:
                def __init__(self, fh, remaining):
                    self.fh, self.remaining = fh, remaining

                def read(self, n=-1):
                    if self.remaining <= 0:
                        return b""
                    n = self.remaining if n < 0 else min(n, self.remaining)
                    data = self.fh.read(n)
                    self.remaining -= len(data)
                    return data

                def close(self):
                    self.fh.close()

            return _RangeFile(f, n)
        except Exception:
            f.close()
            raise


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8123
    root = os.path.dirname(os.path.abspath(__file__))
    handler = functools.partial(RangeHandler, directory=root)
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    print(f"serving {root} at http://127.0.0.1:{port}/ (Range supported)")
    server.serve_forever()


if __name__ == "__main__":
    main()

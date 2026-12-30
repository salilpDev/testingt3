"""Dev server: python serve.py [port]. Forces JS MIME types and disables caching."""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Handler(SimpleHTTPRequestHandler):
    # Windows registry settings can map .js to text/plain, which breaks modules.
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    request_queue_size = 128  # the default of 5 refuses connections when a page loads many modules


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    root = str(Path(__file__).resolve().parent)
    print(f"Terrarium: http://localhost:{port}", flush=True)
    Server(("127.0.0.1", port), partial(Handler, directory=root)).serve_forever()

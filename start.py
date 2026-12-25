"""Starts a tiny local web server for Offline Notes AI and opens your browser.
Needs only Python 3. Works with no internet. Press Ctrl+C to stop."""
import http.server, socketserver, webbrowser, os, sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
os.chdir(os.path.dirname(os.path.abspath(__file__)))

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript",
                      ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml"}
    def log_message(self, *a): pass

socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(("127.0.0.1", PORT), Handler) as httpd:
    url = f"http://localhost:{PORT}/"
    print(f"Offline Notes AI is running at {url}\nLeave this window open while you use it. Ctrl+C to stop.")
    webbrowser.open(url)
    try: httpd.serve_forever()
    except KeyboardInterrupt: print("\nStopped.")

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Servidor local + proxy CORS ligero para 3_buscarenWEB.html.

Sirve la carpeta Actualizar_BUOBH en http://localhost:8010/3_buscarenWEB.html
y expone /proxy?url=... limitado únicamente a los catálogos bibliográficos
oficiales (OPAC UniOvi, BNE, BnF, DNB, LoC, OpenLibrary y Google Books),
para que el navegador pueda consultarlos sin bloqueos CORS.

Solo usa la biblioteca estándar de Python 3 (no requiere pip install).
"""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import ssl
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

def _parse_cli_args():
    port = 8010
    entry = "/3_buscarenWEB.html"
    for arg in sys.argv[1:]:
        if arg.startswith("--page="):
            val = arg.split("=", 1)[1].strip()
            if val:
                entry = val if val.startswith("/") else "/" + val
        elif arg.startswith("/"):
            entry = arg
        elif arg.isdigit():
            port = int(arg)
    return port, entry


PORT, ENTRY_PAGE = _parse_cli_args()
BASE_DIR = Path(__file__).resolve().parent

ALLOWED_HOSTS = {
    "absysweb.cpd.uniovi.es",
    "catalogo.bne.es",
    "catalogue.bnf.fr",
    "services.dnb.de",
    "portal.dnb.de",
    "lx2.loc.gov",
    "openlibrary.org",
    "covers.openlibrary.org",
    "www.googleapis.com",
    "books.google.com",
    "itunes.apple.com",
    "api.crossref.org",
    "api.openalex.org",
    "images-na.ssl-images-amazon.com",
}

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


class BuscadorHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def log_message(self, fmt, *args):
        # Silencia el ruido por cada petición /proxy para mantener la consola limpia
        if args and isinstance(args[0], str) and "/proxy?" in args[0]:
            return
        super().log_message(fmt, *args)

    def _send_cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors()
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/health":
            body = b'{"ok":true,"proxy":true,"entry":"3_buscarenWEB.html"}'
            self.send_response(200)
            self._send_cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/proxy":
            qs = urllib.parse.parse_qs(parsed.query)
            target = (qs.get("url") or [""])[0].strip()
            t_parsed = urllib.parse.urlsplit(target)
            if t_parsed.scheme not in ("http", "https") or (t_parsed.hostname or "").lower() not in ALLOWED_HOSTS:
                msg = b'{"error":"Dominio no permitido en el proxy"}'
                self.send_response(403)
                self._send_cors()
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(msg)))
                self.end_headers()
                self.wfile.write(msg)
                return

            req = urllib.request.Request(
                target,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8",
                    "Accept-Language": "es-ES,es;q=0.9,en;q=0.7",
                },
            )
            ctx = ssl.create_default_context()
            try:
                try:
                    resp_cm = urllib.request.urlopen(req, timeout=20, context=ctx)
                except urllib.error.URLError as ue:
                    if isinstance(ue.reason, ssl.SSLCertVerificationError):
                        resp_cm = urllib.request.urlopen(req, timeout=20, context=ssl._create_unverified_context())
                    else:
                        raise
                with resp_cm as resp:
                    data = resp.read()
                    ctype = resp.headers.get("Content-Type", "text/plain; charset=utf-8")
                    self.send_response(resp.status)
                    self._send_cors()
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
            except urllib.error.HTTPError as e:
                body = e.read() if hasattr(e, "read") else b""
                self.send_response(e.code)
                self._send_cors()
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except Exception as e:
                body = f"Error proxy: {e}".encode("utf-8", errors="replace")
                self.send_response(502)
                self._send_cors()
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            return

        if parsed.path.lower() == "/3_buscarenopac.html":
            self.send_response(302)
            self.send_header("Location", ENTRY_PAGE)
            self.end_headers()
            return

        if parsed.path in ("/", ""):
            self.path = ENTRY_PAGE
        super().do_GET()


def main():
    url = f"http://localhost:{PORT}{ENTRY_PAGE}"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), BuscadorHandler)
    except OSError:
        print(f"\n  El proxy ya estaba activo en el puerto {PORT}. Abriendo:\n  {url}\n")
        if "--no-browser" not in sys.argv:
            webbrowser.open(url)
        return

    print(f"\n  Buscador Web de Títulos (OPAC + BNE + catálogos) activo en:\n  {url}\n")
    print("  Mantén esta ventana abierta mientras buscas títulos. Pulsa Ctrl+C para cerrar.\n")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Servidor detenido.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

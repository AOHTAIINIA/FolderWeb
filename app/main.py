"""Паутина папок: локальный сервер и окно приложения.

Запуск:  python main.py  [--port N] [--no-browser] [--auto-exit]
Собранный FolderWeb.exe всегда работает с --auto-exit.
"""
import argparse
import ctypes
import hmac
import json
import mimetypes
import os
import secrets
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

FROZEN = getattr(sys, "frozen", False)
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import analyzer  # noqa: E402
import winapi  # noqa: E402

STATIC = os.path.normpath(os.path.join(getattr(sys, "_MEIPASS", HERE), "static"))
TOKEN = secrets.token_urlsafe(16)
SESSIONS = {}
SESSIONS_LOCK = threading.Lock()
MAX_SESSIONS = 32
LAST_PING = [time.time()]
IDLE_TIMEOUT = 90  # сек без пинга от окна, затем выход (режим --auto-exit)
VERSION = "1.2.0"

CSP = (
    "default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; "
    "script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
)


def is_admin():
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def is_local_abs(path):
    """Разрешает только непустой абсолютный локальный путь (без UNC \\\\server\\share и NUL)."""
    if not path or len(path) > 1024 or "\x00" in path:
        return False
    norm = os.path.normpath(winapi._strip_prefix(path))
    return os.path.isabs(norm) and not norm.startswith("\\\\")


def safe_static_path(url_path):
    """Возвращает полный путь внутри STATIC или None при попытке выхода за каталог."""
    raw = unquote(url_path)
    if "\x00" in raw or "\\" in raw:
        return None
    rel = "index.html" if raw in ("/", "") else raw.lstrip("/")
    full = os.path.normpath(os.path.join(STATIC, rel))
    try:
        if os.path.commonpath([STATIC, full]) != STATIC:
            return None
    except ValueError:
        return None
    return full if os.path.isfile(full) else None


def token_ok(value):
    return bool(value) and hmac.compare_digest(value, TOKEN)


def get_session(exe, reset=False, create=True):
    key = os.path.normpath(exe).lower()
    with SESSIONS_LOCK:
        s = SESSIONS.get(key)
        if s is None or reset:
            if not create:
                return None
            if len(SESSIONS) >= MAX_SESSIONS and key not in SESSIONS:
                SESSIONS.pop(next(iter(SESSIONS)))
            s = analyzer.Session(exe)
            SESSIONS[key] = s
        return s


def browse_dialog(title="Select application (.exe)", ft_prog="Programs", ft_lnk="Shortcuts", ft_all="All files"):
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    try:
        path = filedialog.askopenfilename(
            parent=root, title=title[:120],
            filetypes=[(ft_prog[:60], "*.exe"), (ft_lnk[:60], "*.lnk"), (ft_all[:60], "*.*")])
    finally:
        root.destroy()
    if path and path.lower().endswith(".lnk"):
        path = resolve_lnk(path) or path
    return os.path.normpath(path) if path else ""


def resolve_lnk(path):
    try:
        ps = ("$s=(New-Object -ComObject WScript.Shell).CreateShortcut($args[0]);"
              "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$s.TargetPath")
        out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps, path],
                             capture_output=True, timeout=10, creationflags=0x08000000)
        t = out.stdout.decode("utf-8", "ignore").strip()
        return t or None
    except Exception:
        return None


def relaunch_as_admin():
    if FROZEN:
        exe, params = sys.executable, ""
    else:
        pyw = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
        exe = pyw if os.path.isfile(pyw) else sys.executable
        params = f'"{os.path.abspath(__file__)}" --auto-exit'
    return ctypes.windll.shell32.ShellExecuteW(None, "runas", exe, params, None, 1) > 32


class Handler(BaseHTTPRequestHandler):
    server_version = "FolderWeb/" + VERSION

    def log_message(self, fmt, *args):
        pass

    def _valid_host(self):
        host = (self.headers.get("Host") or "").lower()
        port = self.server.server_address[1]
        return host in (f"127.0.0.1:{port}", f"localhost:{port}")

    def _send(self, code, body, ctype="application/json; charset=utf-8", cache="no-store"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        if ctype:
            self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", CSP)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def _dispatch(self, method):
        if not self._valid_host():
            return self._send(403, {"error": "invalid host"})
        u = urlparse(self.path)
        q = {k: v[-1] for k, v in parse_qs(u.query).items()}
        hdr_tok = self.headers.get("X-Token", "")
        try:
            if method == "POST" and u.path == "/api/bye":
                if token_ok(hdr_tok) or token_ok(q.get("t", "")):
                    # окно закрыто или перезагружается: даём 6 секунд на повторный пинг
                    LAST_PING[0] = min(LAST_PING[0], time.time() - IDLE_TIMEOUT + 6)
                return self._send(204, b"", None)
            if method == "GET" and u.path == "/api/icon":
                if not (token_ok(hdr_tok) or token_ok(q.get("t", ""))):
                    return self._send(403, {"error": "bad token"})
                p = q.get("path", "")
                png = winapi.extract_exe_icon_png(p, 48) if is_local_abs(p) else None
                if not png:
                    return self._send(204, b"", None, cache="private, max-age=3600")
                return self._send(200, png, "image/png", cache="private, max-age=3600")
            if u.path.startswith("/api/"):
                if not token_ok(hdr_tok):
                    return self._send(403, {"error": "bad token"})
                LAST_PING[0] = time.time()
                return self._api(method, u.path[5:], q)
            if method == "GET":
                return self._static(u.path)
            return self._send(405, {"error": "method not allowed"})
        except Exception as e:
            traceback.print_exc()
            return self._send(500, {"error": str(e)})

    def _static(self, path):
        full = safe_static_path(path)
        if not full:
            return self._send(404, "not found", "text/plain; charset=utf-8")
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if full.endswith(".js"):
            ctype = "text/javascript"
        if ctype.startswith("text/"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as f:
            self._send(200, f.read(), ctype)

    def _api(self, method, name, q):
        if method == "GET":
            hide = [h for h in q.get("hide", "").split(",") if h]
            if name == "ping":
                return self._send(200, {"ok": True})
            if name == "status":
                return self._send(200, {"admin": is_admin(), "self": sys.executable, "version": VERSION, "frozen": FROZEN})
            if name == "apps":
                return self._send(200, analyzer.running_apps())
            if name == "analyze":
                exe = q.get("exe", "")
                if not is_local_abs(exe):
                    return self._send(400, {"error": "invalid exe path"})
                s = get_session(exe, reset=q.get("reset") == "1")
                with s.lock:
                    s.static_scan()
                    s.runtime_scan()
                    return self._send(200, s.build_graph(hide))
            if name == "graph":
                exe = q.get("exe", "")
                if not is_local_abs(exe):
                    return self._send(400, {"error": "invalid exe path"})
                s = get_session(exe, create=False)
                if s is None:
                    return self._send(404, {"error": "session not found"})
                with s.lock:
                    return self._send(200, s.build_graph(hide))
            if name == "size":
                p = q.get("path", "")
                if not is_local_abs(p) or not os.path.isdir(p):
                    return self._send(404, {"error": "folder not found"})
                return self._send(200, analyzer.folder_size(p))
            return self._send(404, {"error": "unknown api"})

        if name == "browse":
            return self._send(200, {"path": browse_dialog(
                q.get("title") or "Select application (.exe)",
                q.get("prog") or "Programs",
                q.get("lnk") or "Shortcuts",
                q.get("all") or "All files",
            )})
        if name == "launch":
            exe = q.get("exe", "")
            if not is_local_abs(exe) or os.path.splitext(exe)[1].lower() != ".exe" or not os.path.isfile(exe):
                return self._send(400, {"error": "exe file not found"})
            os.startfile(os.path.normpath(exe))
            return self._send(200, {"ok": True})
        if name == "elevate":
            if relaunch_as_admin():
                threading.Timer(1.5, lambda: os._exit(0)).start()
                return self._send(200, {"ok": True})
            return self._send(400, {"error": "elevation canceled"})
        if name == "open":
            p = q.get("path", "")
            if not is_local_abs(p):
                return self._send(400, {"error": "invalid path"})
            norm = os.path.normpath(p)
            if os.path.isdir(norm):
                subprocess.Popen(["explorer", norm])
            elif os.path.exists(norm):
                subprocess.Popen(["explorer", "/select,", norm])
            else:
                return self._send(404, {"error": "path not found"})
            return self._send(200, {"ok": True})
        return self._send(404, {"error": "unknown api"})


def find_app_browser():
    env = os.environ.get
    cands = [
        os.path.join(env("ProgramFiles(x86)", ""), r"Microsoft\Edge\Application\msedge.exe"),
        os.path.join(env("ProgramFiles", ""), r"Microsoft\Edge\Application\msedge.exe"),
        os.path.join(env("ProgramFiles", ""), r"Google\Chrome\Application\chrome.exe"),
        os.path.join(env("ProgramFiles(x86)", ""), r"Google\Chrome\Application\chrome.exe"),
        os.path.join(env("LOCALAPPDATA", ""), r"Google\Chrome\Application\chrome.exe"),
    ]
    return next((c for c in cands if c and os.path.isfile(c)), None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--auto-exit", action="store_true", help="выйти, когда окно закрыто")
    args = ap.parse_args()
    auto_exit = args.auto_exit or FROZEN

    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = f"http://127.0.0.1:{srv.server_address[1]}/?t={TOKEN}"
    print("Паутина папок запущена:", url, flush=True)

    if not args.no_browser:
        b = find_app_browser()
        if b:
            prof = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "FolderWeb", "browser")
            subprocess.Popen([b, f"--app={url}", f"--user-data-dir={prof}", "--window-size=1500,920",
                              "--no-first-run", "--no-default-browser-check"])
        else:
            webbrowser.open(url)

    if auto_exit:
        def watchdog():
            while True:
                time.sleep(3)
                if time.time() - LAST_PING[0] > IDLE_TIMEOUT:
                    os._exit(0)
        threading.Thread(target=watchdog, daemon=True).start()

    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

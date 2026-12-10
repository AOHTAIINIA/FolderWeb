"""FolderWeb: нативное окно Windows (WebView2) и локальный сервер анализа.

Запуск:  FolderWeb.exe   или   python app/main.py [--port N] [--browser] [--no-browser] [--auto-exit]
"""
import argparse
import ctypes
import hmac
import json
import mimetypes
import os
import re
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
BUNDLE = getattr(sys, "_MEIPASS", HERE)
sys.path.insert(0, HERE)
import analyzer  # noqa: E402
import winapi  # noqa: E402

STATIC = os.path.normpath(os.path.join(BUNDLE, "static"))
ICON_PATH = next(
    (p for p in (os.path.join(BUNDLE, "icon.ico"), os.path.join(HERE, "..", "build", "icon.ico")) if os.path.isfile(p)),
    None,
)
DATA_DIR = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "FolderWeb")
PREFS_PATH = os.path.join(DATA_DIR, "prefs.json")

TOKEN = secrets.token_urlsafe(16)
SESSIONS = {}
SESSIONS_LOCK = threading.Lock()
MAX_SESSIONS = 32
MAX_SAVE_BYTES = 25 * 1024 * 1024
LAST_PING = [time.time()]
IDLE_TIMEOUT = 90
VERSION = "1.4.0"
VALID_LANGS = {"ru", "en", "es", "pl", "uk", "zh", "ja", "ko"}
VALID_LAYOUTS = {"force", "radial"}
MAX_RECENT = 6
NATIVE_WIN = [None]
NATIVE_HWND = [0]

CSP = (
    "default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; "
    "script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
)


def is_admin():
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


_DRIVE_ABS = re.compile(r"^[A-Za-z]:\\")
_RESERVED_NAMES = (
    {"con", "prn", "aux", "nul"}
    | {f"com{i}" for i in range(1, 10)}
    | {f"lpt{i}" for i in range(1, 10)}
)


def is_local_abs(path):
    """Разрешает только локальный абсолютный путь с буквой диска (без UNC и NUL)."""
    if not path or len(path) > 1024 or "\x00" in path:
        return False
    norm = os.path.normpath(winapi._strip_prefix(path))
    return bool(_DRIVE_ABS.match(norm))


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


def safe_filename(name):
    base = re.sub(r"[^A-Za-z0-9._-]", "_", os.path.basename(name or "")).lstrip(".")
    stem, ext = os.path.splitext(base)
    if ext.lower() not in (".png", ".json") or not stem or stem.lower() in _RESERVED_NAMES or len(base) > 120:
        return None
    return base


def token_ok(value):
    return bool(value) and hmac.compare_digest(value, TOKEN)


def load_prefs():
    try:
        with open(PREFS_PATH, "r", encoding="utf-8") as f:
            d = json.load(f)
        out = {}
        if d.get("theme") in ("light", "dark"):
            out["theme"] = d["theme"]
        if d.get("lang") in VALID_LANGS:
            out["lang"] = d["lang"]
        if d.get("layout") in VALID_LAYOUTS:
            out["layout"] = d["layout"]
        rec = d.get("recent")
        if isinstance(rec, list):
            clean = []
            seen = set()
            for item in rec:
                if isinstance(item, str) and is_local_abs(item):
                    norm = os.path.normpath(winapi._strip_prefix(item))
                    if norm.lower() not in seen:
                        seen.add(norm.lower())
                        clean.append(norm)
                        if len(clean) >= MAX_RECENT:
                            break
            if clean:
                out["recent"] = clean
        return out
    except (OSError, ValueError, TypeError):
        return {}


def save_prefs(theme=None, lang=None, layout=None, add_recent=None):
    cur = load_prefs()
    if theme in ("light", "dark"):
        cur["theme"] = theme
    if lang in VALID_LANGS:
        cur["lang"] = lang
    if layout in VALID_LAYOUTS:
        cur["layout"] = layout
    if add_recent and is_local_abs(add_recent):
        norm = os.path.normpath(winapi._strip_prefix(add_recent))
        prev = [p for p in cur.get("recent", []) if p.lower() != norm.lower()]
        cur["recent"] = ([norm] + prev)[:MAX_RECENT]
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(PREFS_PATH, "w", encoding="utf-8") as f:
            json.dump(cur, f, ensure_ascii=False)
    except OSError:
        pass
    return cur


def initial_dark():
    t = load_prefs().get("theme")
    return t == "dark" if t else winapi.system_prefers_dark()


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


def _unwrap_dialog_result(res):
    if isinstance(res, (list, tuple)):
        return res[0] if res else ""
    return res or ""


def _tk_dialog(fn):
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    try:
        return fn(root, filedialog)
    finally:
        root.destroy()


def browse_dialog(title="Select application (.exe)", ft_prog="Programs", ft_lnk="Shortcuts", ft_all="All files"):
    win = NATIVE_WIN[0]
    if win is not None:
        import webview
        mode = webview.FileDialog.OPEN if hasattr(webview, "FileDialog") else webview.OPEN_DIALOG
        ft = (f"{ft_prog[:60]} (*.exe)", f"{ft_lnk[:60]} (*.lnk)", f"{ft_all[:60]} (*.*)")
        path = _unwrap_dialog_result(win.create_file_dialog(mode, file_types=ft))
    else:
        path = _tk_dialog(lambda root, fd: fd.askopenfilename(
            parent=root, title=title[:120],
            filetypes=[(ft_prog[:60], "*.exe"), (ft_lnk[:60], "*.lnk"), (ft_all[:60], "*.*")]))
    if path and path.lower().endswith(".lnk"):
        path = resolve_lnk(path) or path
    return os.path.normpath(path) if path else ""


def save_dialog(filename, data):
    ext = os.path.splitext(filename)[1].lower()
    label = "PNG image" if ext == ".png" else "JSON file"
    win = NATIVE_WIN[0]
    if win is not None:
        import webview
        mode = webview.FileDialog.SAVE if hasattr(webview, "FileDialog") else webview.SAVE_DIALOG
        path = _unwrap_dialog_result(win.create_file_dialog(
            mode, save_filename=filename, file_types=(f"{label} (*{ext})",)))
    else:
        path = _tk_dialog(lambda root, fd: fd.asksaveasfilename(
            parent=root, initialfile=filename, defaultextension=ext, filetypes=[(label, f"*{ext}")]))
    if not path:
        return None
    norm = os.path.normpath(path)
    with open(norm, "wb") as f:
        f.write(data)
    return norm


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
        params = f'"{os.path.abspath(__file__)}"'
    return ctypes.windll.shell32.ShellExecuteW(None, "runas", exe, params, None, 1) > 32


class Handler(BaseHTTPRequestHandler):
    server_version = "FolderWeb/" + VERSION

    def log_message(self, fmt, *args):
        pass

    def _valid_host(self):
        host = (self.headers.get("Host") or "").lower()
        port = self.server.server_address[1]
        if host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return False
        origin = (self.headers.get("Origin") or "").lower()
        return not origin or origin in (f"http://127.0.0.1:{port}", f"http://localhost:{port}")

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
                return self._api_get(u.path[5:], q) if method == "GET" else self._api_post(u.path[5:], q)
            if method == "GET":
                return self._static(u.path)
            return self._send(405, {"error": "method not allowed"})
        except OSError as e:
            return self._send(500, {"error": str(e)})
        except Exception:
            traceback.print_exc()
            return self._send(500, {"error": "internal error"})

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
            raw = f.read()
        if full.endswith("index.html") and NATIVE_WIN[0] is not None and initial_dark():
            raw = raw.replace(b'<html lang="ru">', b'<html lang="ru" data-theme="dark">', 1)
        self._send(200, raw, ctype)

    def _api_get(self, name, q):
        hide = [h for h in q.get("hide", "").split(",") if h]
        if name == "ping":
            return self._send(200, {"ok": True})
        if name == "status":
            return self._send(200, {
                "admin": is_admin(), "self": sys.executable, "version": VERSION,
                "frozen": FROZEN, "native": NATIVE_WIN[0] is not None, "prefs": load_prefs(),
            })
        if name == "apps":
            return self._send(200, analyzer.running_apps())
        if name == "analyze":
            exe = q.get("exe", "")
            if not is_local_abs(exe):
                return self._send(400, {"error": "invalid exe path"})
            s = get_session(exe, reset=q.get("reset") == "1")
            if os.path.isfile(exe):
                save_prefs(add_recent=exe)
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

    def _api_post(self, name, q):
        if name == "prefs":
            theme = q.get("theme")
            lang = q.get("lang")
            layout = q.get("layout")
            saved = save_prefs(theme=theme, lang=lang, layout=layout)
            if theme in ("light", "dark") and NATIVE_HWND[0]:
                winapi.set_window_dark_titlebar(NATIVE_HWND[0], theme == "dark")
            title = (q.get("title") or "").strip()[:80]
            if title and NATIVE_WIN[0] is not None:
                try:
                    NATIVE_WIN[0].set_title(title)
                except Exception:
                    pass
            return self._send(200, saved)
        if name == "save":
            fname = safe_filename(q.get("name", ""))
            if not fname:
                return self._send(400, {"error": "invalid filename"})
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return self._send(400, {"error": "invalid length"})
            if length <= 0 or length > MAX_SAVE_BYTES:
                return self._send(413 if length > MAX_SAVE_BYTES else 400, {"error": "invalid payload size"})
            data = self.rfile.read(length)
            if len(data) != length:
                return self._send(400, {"error": "incomplete payload"})
            saved_path = save_dialog(fname, data)
            return self._send(200, {"path": saved_path or ""})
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
            norm = os.path.normpath(winapi._strip_prefix(exe))
            subprocess.Popen([norm], cwd=os.path.dirname(norm), close_fds=True)
            return self._send(200, {"ok": True})
        if name == "elevate":
            if relaunch_as_admin():
                threading.Timer(0.8, lambda: os._exit(0)).start()
                return self._send(200, {"ok": True})
            return self._send(400, {"error": "elevation canceled"})
        if name == "open":
            p = q.get("path", "")
            if not is_local_abs(p):
                return self._send(400, {"error": "invalid path"})
            norm = os.path.normpath(winapi._strip_prefix(p))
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


def run_native_window(url):
    import webview
    winapi.set_app_user_model_id("AOHTAIINIA.FolderWeb.1")
    dark = initial_dark()
    bg = "#141311" if dark else "#ebe6da"
    storage = os.path.join(DATA_DIR, "webview")
    os.makedirs(storage, exist_ok=True)
    win = webview.create_window("FolderWeb", url, width=1460, height=900, min_size=(820, 620), background_color=bg)
    NATIVE_WIN[0] = win

    icon_applied = [False]

    def apply_chrome():
        try:
            hwnd = win.native.Handle.ToInt64() if win.native else 0
            if hwnd:
                NATIVE_HWND[0] = hwnd
                if not icon_applied[0]:
                    winapi.set_window_icon(hwnd, ICON_PATH)
                    icon_applied[0] = True
                winapi.set_window_dark_titlebar(hwnd, initial_dark())
        except Exception:
            pass

    win.events.shown += apply_chrome
    win.events.loaded += apply_chrome
    win.events.closed += lambda: threading.Timer(1.5, lambda: os._exit(0)).start()
    webview.start(gui="edgechromium", private_mode=False, storage_path=storage, icon=ICON_PATH)


def open_in_browser(url):
    b = find_app_browser()
    if b:
        prof = os.path.join(DATA_DIR, "browser")
        subprocess.Popen([b, f"--app={url}", f"--user-data-dir={prof}", "--window-size=1500,920",
                          "--no-first-run", "--no-default-browser-check"])
    else:
        webbrowser.open(url)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--browser", action="store_true", help="открыть в браузере вместо отдельного окна")
    ap.add_argument("--no-browser", action="store_true", help="запустить только локальный сервер")
    ap.add_argument("--auto-exit", action="store_true", help="выйти, когда окно браузера закрыто")
    args = ap.parse_args()

    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = f"http://127.0.0.1:{srv.server_address[1]}/?t={TOKEN}"
    print("FolderWeb:", url, flush=True)

    if not args.no_browser and not args.browser:
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            run_native_window(url)
            srv.shutdown()
            os._exit(0)
        except Exception:
            NATIVE_WIN[0] = None
            NATIVE_HWND[0] = 0
            open_in_browser(url)
            args.auto_exit = True
    elif args.browser:
        open_in_browser(url)
        args.auto_exit = args.auto_exit or FROZEN

    if args.auto_exit:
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

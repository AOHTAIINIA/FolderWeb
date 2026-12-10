"""Unit, functional, and security tests for FolderWeb (stdlib only)."""
import http.client
import json
import os
import pathlib
import sys
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from urllib.parse import quote

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "app"))
sys.path.insert(0, str(ROOT / "scripts"))

import analyzer  # noqa: E402
import main  # noqa: E402
import release_notes  # noqa: E402
import winapi  # noqa: E402


class TestWinapi(unittest.TestCase):
    def test_strip_prefix(self):
        self.assertEqual(winapi._strip_prefix(r"\\?\C:\Foo\Bar"), r"C:\Foo\Bar")
        self.assertEqual(winapi._strip_prefix(r"\\?\UNC\srv\share\a"), r"\\srv\share\a")
        self.assertEqual(winapi._strip_prefix(r"C:\Foo"), r"C:\Foo")

    def test_current_process_queries(self):
        pid = os.getpid()
        img = winapi.process_image_path(pid)
        self.assertTrue(img and os.path.isfile(img))
        self.assertGreater(len(winapi.process_modules(pid)), 0)
        cwd, cmd = winapi.process_peb_info(pid)
        self.assertTrue(cwd and os.path.isdir(cwd))
        self.assertTrue(cmd and "python" in cmd.lower())

    def test_version_and_icon(self):
        info = winapi.version_info(sys.executable)
        self.assertIsInstance(info, dict)
        png = winapi.extract_exe_icon_png(sys.executable, 32)
        if png is not None:
            self.assertTrue(png.startswith(b"\x89PNG\r\n\x1a\n"))
        self.assertIsNone(winapi.extract_exe_icon_png(r"\\evil.example\share\a.exe"))
        self.assertIsNone(winapi.extract_exe_icon_png(__file__))

    def test_cache_put_limit(self):
        cache, lock = {}, threading.Lock()
        for i in range(5):
            winapi._cache_put(cache, lock, i, i, 3)
        self.assertLessEqual(len(cache), 3)
        self.assertEqual(cache[4], 4)


class TestAnalyzer(unittest.TestCase):
    def test_path_helpers(self):
        self.assertTrue(analyzer.is_under(analyzer.K(r"C:\App\Sub"), analyzer.K(r"C:\App")))
        self.assertTrue(analyzer.is_under(analyzer.K("C:\\App\\"), analyzer.K(r"C:\App")))
        self.assertFalse(analyzer.is_under(analyzer.K(r"C:\App2\Sub"), analyzer.K(r"C:\App")))
        self.assertEqual(analyzer.norm_name("My-App 2.0!"), "myapp20")

    def test_install_root_detection(self):
        self.assertEqual(
            analyzer.Session(r"C:\Users\Test\AppData\Local\Discord\app-1.0.9\Discord.exe").install_root,
            r"C:\Users\Test\AppData\Local\Discord",
        )
        self.assertEqual(
            analyzer.Session(r"C:\Program Files\AcmeTool\bin\x64\tool.exe").install_root,
            r"C:\Program Files\AcmeTool",
        )
        self.assertIsNone(analyzer.Session(os.path.join(analyzer.WINDIR, "System32", "notepad.exe")).install_root)

    def test_categories_and_graph_filtering(self):
        s = analyzer.Session(r"C:\Program Files\DemoApp\DemoApp.exe")
        s.add_dir(r"\\?\C:\Program Files\DemoApp\data", "handle", s.app_key)
        s.add_dir(os.path.join(analyzer.TEMP, "demo_tmp"), "handle", s.app_key)
        s.add_dir(os.path.join(analyzer.WINDIR, "Fonts"), "handle", s.app_key)
        s.add_dir(r"C:\SharedLib", "module", s.app_key)

        self.assertEqual(s.category(analyzer.K(r"C:\Program Files\DemoApp\data")), "owned")
        self.assertEqual(s.category(analyzer.K(os.path.join(analyzer.TEMP, "demo_tmp"))), "temp")
        self.assertEqual(s.category(analyzer.K(os.path.join(analyzer.WINDIR, "Fonts"))), "system")
        self.assertEqual(s.category(analyzer.K(r"C:\SharedLib")), "shared")

        # Extended prefix \\?\ must not duplicate owned roots
        self.assertEqual(sum(1 for p in s.owned_roots.values() if p.startswith("\\\\?\\")), 0)

        g = s.build_graph(hide=["system", "owned"])
        cats = {n["cat"] for n in g["nodes"] if n["type"] == "folder" and n["touched"]}
        self.assertEqual(cats, {"temp", "shared"})

    def test_extract_paths_and_folder_size(self):
        with tempfile.TemporaryDirectory(prefix="fw test ") as td:
            sub = os.path.join(td, "nested")
            os.makedirs(sub)
            f1 = os.path.join(td, "alpha.txt")
            f2 = os.path.join(sub, "beta.bin")
            with open(f1, "wb") as h:
                h.write(b"hello")
            with open(f2, "wb") as h:
                h.write(b"1234567890")
            found = analyzer.extract_paths(f'app.exe --cfg="{f1}" --dir "{sub}" --missing C:\\no_such_fw_path_999')
            found_k = {analyzer.K(p) for p in found}
            self.assertIn(analyzer.K(f1), found_k)
            self.assertIn(analyzer.K(sub), found_k)

            sz = analyzer.folder_size(td)
            self.assertEqual(sz["bytes"], 15)
            self.assertEqual(sz["files"], 2)
            self.assertEqual(sz["dirs"], 1)
            self.assertFalse(sz["partial"])


class TestServerSecurity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), main.Handler)
        cls.port = cls.srv.server_address[1]
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def req(self, method, path, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conn.request(method, path, headers=headers or {})
            resp = conn.getresponse()
            body = resp.read()
            return resp.status, dict(resp.getheaders()), body
        finally:
            conn.close()

    def auth(self):
        return {"X-Token": main.TOKEN}

    def test_safe_static_path_and_sibling_prefix(self):
        self.assertTrue(main.safe_static_path("/").endswith("index.html"))
        self.assertTrue(main.safe_static_path("/theme.js").endswith("theme.js"))
        for bad in ("/../main.py", "/%2e%2e/main.py", "/..\\main.py", "/index.html%00.js", "/D:/Windows/win.ini"):
            self.assertIsNone(main.safe_static_path(bad), bad)
        with tempfile.TemporaryDirectory() as td:
            real_static = os.path.join(td, "static")
            sibling = os.path.join(td, "static_secret")
            os.makedirs(real_static)
            os.makedirs(sibling)
            secret = os.path.join(sibling, "key.txt")
            pathlib.Path(secret).write_text("x", "utf-8")
            old = main.STATIC
            try:
                main.STATIC = real_static
                self.assertIsNone(main.safe_static_path("/../static_secret/key.txt"))
            finally:
                main.STATIC = old

    def test_is_local_abs(self):
        self.assertTrue(main.is_local_abs(r"C:\Windows\notepad.exe"))
        for bad in ("", "relative\\a.exe", "/root/only", "C:drive_rel.exe", r"\\server\share\a.exe", r"\\?\GLOBALROOT\x", "C:\\a\x00.exe", "C:\\" + "a" * 1100):
            self.assertFalse(main.is_local_abs(bad), repr(bad))

    def test_host_header_and_security_headers(self):
        st, _, _ = self.req("GET", "/", {"Host": "evil.example:80"})
        self.assertEqual(st, 403)
        st, _, _ = self.req("POST", "/api/bye?t=x", {"Origin": "https://evil.example"})
        self.assertEqual(st, 403)
        st, hdrs, _ = self.req("GET", "/")
        self.assertEqual(st, 200)
        low = {k.lower(): v for k, v in hdrs.items()}
        self.assertEqual(low.get("x-content-type-options"), "nosniff")
        self.assertEqual(low.get("x-frame-options"), "DENY")
        self.assertEqual(low.get("referrer-policy"), "no-referrer")
        self.assertIn("script-src 'self'", low.get("content-security-policy", ""))

    def test_token_enforcement(self):
        for ep in ("/api/status", "/api/ping", "/api/apps", "/api/icon?path=" + quote(sys.executable)):
            st, _, _ = self.req("GET", ep)
            self.assertEqual(st, 403, ep)
            st, _, _ = self.req("GET", ep, {"X-Token": "wrong"})
            self.assertEqual(st, 403, ep)
        st, _, body = self.req("GET", "/api/status", self.auth())
        self.assertEqual(st, 200)
        data = json.loads(body)
        self.assertEqual(data["version"], main.VERSION)

    def test_icon_endpoint(self):
        st, hdrs, body = self.req("GET", f"/api/icon?path={quote(sys.executable)}&t={quote(main.TOKEN)}")
        self.assertIn(st, (200, 204))
        if st == 200:
            self.assertEqual(hdrs.get("Content-Type"), "image/png")
            self.assertTrue(body.startswith(b"\x89PNG"))
        st, _, _ = self.req("GET", f"/api/icon?path={quote(r'\\evil\share\a.exe')}&t={quote(main.TOKEN)}")
        self.assertEqual(st, 204)

    def test_mutating_endpoints_require_post_and_validation(self):
        for ep in ("/api/launch?exe=C:\\x.exe", "/api/open?path=C:\\", "/api/elevate", "/api/browse"):
            st, _, _ = self.req("GET", ep, self.auth())
            self.assertEqual(st, 404, ep)
        with tempfile.NamedTemporaryFile(suffix=".bat", delete=False) as tf:
            bat = tf.name
        try:
            for bad in (bat, r"\\evil\share\run.exe", r"relative\run.exe", r"C:\no_such_fw_999.exe"):
                st, _, _ = self.req("POST", f"/api/launch?exe={quote(bad)}", self.auth())
                self.assertEqual(st, 400, bad)
        finally:
            os.remove(bat)
        st, _, _ = self.req("POST", f"/api/open?path={quote(r'\\evil\share')}", self.auth())
        self.assertEqual(st, 400)
        st, _, _ = self.req("POST", "/api/open?path=relative", self.auth())
        self.assertEqual(st, 400)
        st, _, _ = self.req("POST", f"/api/open?path={quote(r'C:\no_such_fw_dir_999')}", self.auth())
        self.assertEqual(st, 404)

    def test_analyze_graph_and_session_cap(self):
        main.SESSIONS.clear()
        st, _, _ = self.req("GET", f"/api/graph?exe={quote(r'C:\NotAnalyzed\a.exe')}", self.auth())
        self.assertEqual(st, 404)
        self.assertEqual(len(main.SESSIONS), 0)

        st, _, _ = self.req("GET", "/api/analyze?exe=relative.exe", self.auth())
        self.assertEqual(st, 400)
        st, _, _ = self.req("GET", f"/api/analyze?exe={quote(r'\\evil\share\a.exe')}", self.auth())
        self.assertEqual(st, 400)

        q = quote(sys.executable)
        st, _, body = self.req("GET", f"/api/analyze?exe={q}&hide=system", self.auth())
        self.assertEqual(st, 200)
        g = json.loads(body)
        self.assertIn("nodes", g)
        self.assertIn("edges", g)
        self.assertEqual(g["summary"]["scan"], 1)

        st, _, _ = self.req("GET", f"/api/graph?exe={q}", self.auth())
        self.assertEqual(st, 200)

        for i in range(main.MAX_SESSIONS + 5):
            main.get_session(f"C:\\Cap\\app_{i}.exe")
        self.assertEqual(len(main.SESSIONS), main.MAX_SESSIONS)
        main.SESSIONS.clear()

    def test_bye_requires_token(self):
        now = time.time()
        main.LAST_PING[0] = now
        st, _, _ = self.req("POST", "/api/bye?t=invalid")
        self.assertEqual(st, 204)
        self.assertEqual(main.LAST_PING[0], now)
        st, _, _ = self.req("POST", f"/api/bye?t={quote(main.TOKEN)}")
        self.assertEqual(st, 204)
        self.assertLess(main.LAST_PING[0], now)

    def test_prefs_and_save_validation(self):
        with tempfile.TemporaryDirectory() as td:
            old_dir, old_path = main.DATA_DIR, main.PREFS_PATH
            try:
                main.DATA_DIR = td
                main.PREFS_PATH = os.path.join(td, "prefs.json")
                st, _, body = self.req("POST", "/api/prefs?theme=dark&lang=ja&layout=radial", self.auth())
                self.assertEqual(st, 200)
                self.assertEqual(json.loads(body), {"theme": "dark", "lang": "ja", "layout": "radial"})
                st, _, body = self.req("POST", "/api/prefs?theme=neon&lang=xx&layout=spiral", self.auth())
                self.assertEqual(st, 200)
                self.assertEqual(json.loads(body), {"theme": "dark", "lang": "ja", "layout": "radial"})
                saved = main.save_prefs(add_recent=r"C:\Apps\Demo.exe")
                self.assertEqual(saved["recent"], [r"C:\Apps\Demo.exe"])
                saved = main.save_prefs(add_recent=r"\\evil\share\x.exe")
                self.assertEqual(saved["recent"], [r"C:\Apps\Demo.exe"])
            finally:
                main.DATA_DIR, main.PREFS_PATH = old_dir, old_path

        for bad in ("evil.exe", "run.bat", "../out.png", "", "a" * 130 + ".png"):
            st, _, _ = self.req("POST", f"/api/save?name={quote(bad)}", self.auth())
            if bad == "../out.png":
                self.assertEqual(st, 400)  # empty body rejected; basename sanitized to out.png
            else:
                self.assertEqual(st, 400, bad)
        self.assertEqual(main.safe_filename("../my graph.png"), "my_graph.png")
        for bad_name in ("payload.exe", "CON.png", "nul.json", "com1.png", ".png"):
            self.assertIsNone(main.safe_filename(bad_name), bad_name)

    def test_release_notes_extract(self):
        notes = release_notes.build_notes(f"v{main.VERSION}")
        self.assertIn("### ", notes)
        self.assertIn("Get-FileHash", notes)
        self.assertIn("Native Windows desktop window", release_notes.build_notes("v1.3.0"))
        with self.assertRaises(ValueError):
            release_notes.extract_section("## [1.0.0]\n- init\n", "v9.9.9")


if __name__ == "__main__":
    unittest.main()

"""Сбор и анализ папок, связанных с приложением, и построение графа («паутины»)."""
import os
import re
import threading
import time
import winreg
from collections import defaultdict

import winapi

ENV = os.environ
USERPROFILE = ENV.get("USERPROFILE", os.path.expanduser("~"))
APPDATA = ENV.get("APPDATA", os.path.join(USERPROFILE, "AppData", "Roaming"))
LOCALAPPDATA = ENV.get("LOCALAPPDATA", os.path.join(USERPROFILE, "AppData", "Local"))
LOCALLOW = os.path.join(USERPROFILE, "AppData", "LocalLow")
PROGRAMDATA = ENV.get("PROGRAMDATA", r"C:\ProgramData")
PROGRAMFILES = ENV.get("ProgramFiles", r"C:\Program Files")
PROGRAMFILES86 = ENV.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
WINDIR = ENV.get("WINDIR", r"C:\Windows")
TEMP = os.path.normpath(ENV.get("TEMP", os.path.join(LOCALAPPDATA, "Temp")))
PUBLIC = ENV.get("PUBLIC", r"C:\Users\Public")


def K(p):
    """Ключ пути: нормализованный, в нижнем регистре."""
    return os.path.normpath(p).rstrip("\\").lower() if len(p) > 3 else os.path.normpath(p).lower()


def is_under(key, root_key):
    return key == root_key or key.startswith(root_key.rstrip("\\") + "\\")


# Каталоги-«базы»: выше них корень установки не поднимается
BASE_DIRS = [USERPROFILE, APPDATA, LOCALAPPDATA, LOCALLOW, PROGRAMDATA, PROGRAMFILES, PROGRAMFILES86,
             os.path.join(LOCALAPPDATA, "Programs"), os.path.join(USERPROFILE, "Documents"),
             os.path.join(USERPROFILE, "Desktop"), os.path.join(USERPROFILE, "Downloads"),
             os.path.join(PROGRAMFILES, "Common Files"), os.path.join(PROGRAMFILES86, "Common Files"),
             os.path.join(PROGRAMFILES, "WindowsApps"), os.path.join(LOCALAPPDATA, "Packages"),
             os.path.dirname(USERPROFILE), TEMP, WINDIR]
BASE_KEYS = {K(p) for p in BASE_DIRS}

GENERIC = {
    "app", "apps", "application", "bin", "program", "programs", "windows", "microsoft", "system", "system32",
    "syswow64", "common", "commonfiles", "update", "updater", "setup", "install", "installer", "launcher",
    "helper", "service", "services", "host", "client", "main", "x64", "x86", "win64", "win32", "amd64",
    "local", "roaming", "temp", "tmp", "data", "user", "users", "default", "google", "files", "programfiles",
    "programfilesx86", "appdata", "resources", "current", "runtime", "tools", "lib", "core", "shell", "cmd",
    "explorer", "desktop", "documents", "downloads", "cache", "config", "settings", "packages", "windowsapps",
    "llc", "inc", "corporation", "software", "team", "project", "release", "stable", "portable",
}
SUBDIR_NAMES = {"bin", "x64", "x86", "app", "current", "resources", "program", "win64", "win32", "amd64", "bin64",
                "bin32", "binaries", "release", "dist", "build"}
LEGAL = re.compile(r"\b(llc|inc|ltd|limited|corp|corporation|co|gmbh|ag|s\.?a\.?|plc|pty|oy|ab|bv|software|"
                   r"technologies|technology|foundation|incorporated)\b\.?", re.I)
VERSION_RE = re.compile(r"^(app-)?v?\d+(\.\d+)+.*$", re.I)


def norm_name(s):
    return "".join(ch for ch in s.lower() if ch.isalnum())


# ----------------------------------------------------------------------------
class FolderRec:
    __slots__ = ("path", "key", "sources", "procs", "files", "file_count", "first_scan", "last_scan")

    def __init__(self, path, key, scan):
        self.path = path
        self.key = key
        self.sources = set()
        self.procs = set()
        self.files = set()
        self.file_count = 0
        self.first_scan = scan
        self.last_scan = scan


class Session:
    """Накопленные данные об одном приложении (exe)."""

    def __init__(self, exe):
        self.exe = os.path.normpath(winapi._strip_prefix(exe))
        self.exe_key = K(self.exe)
        self.lock = threading.RLock()
        self.info = winapi.version_info(self.exe) if os.path.exists(self.exe) else {}
        self.tokens, self.company = self._build_tokens()
        self.install_root = self._detect_install_root()
        self.owned_roots = {}  # key -> path
        self.folders = {}  # key -> FolderRec
        self.procs = {}  # proc_key -> dict
        self.spawn = set()  # (parent_proc_key, child_proc_key)
        self.registry = {}  # reg path -> set(sources)
        self.denied = set()
        self.scan_no = 0
        self.alive_pids = set()
        self.seen_pids = set()
        self.static_done = False
        self._isdir = {}
        self.app_key = "proc:" + self.exe_key
        self.procs[self.app_key] = self._new_proc(self.exe)
        if self.install_root and not is_under(K(self.install_root), K(WINDIR)):
            self.owned_roots[K(self.install_root)] = self.install_root

    # ---- токены имени -----------------------------------------------------
    def _build_tokens(self):
        cands = []
        stem = os.path.splitext(os.path.basename(self.exe))[0]
        cands.append(stem)
        for f in ("ProductName", "FileDescription"):
            v = self.info.get(f)
            if v and len(v) <= 40:
                cands.append(v)
        parent = os.path.basename(os.path.dirname(self.exe))
        if parent and norm_name(parent) not in GENERIC and not VERSION_RE.match(parent):
            cands.append(parent)
        tokens = []
        for c in cands:
            n = norm_name(c)
            if len(n) >= 3 and n not in GENERIC and n not in tokens and not n.isdigit():
                tokens.append(n)
        company = None
        if self.info.get("CompanyName"):
            company = norm_name(LEGAL.sub("", self.info["CompanyName"]))
            if len(company) < 3:
                company = None
        return tokens, company

    def name_matches(self, name):
        n = norm_name(name)
        if not n:
            return False
        for t in self.tokens:
            if n == t:
                return True
            if len(t) >= 5 and n.startswith(t) and len(n) - len(t) <= 12:
                return True
        return False

    def _detect_install_root(self):
        d = os.path.dirname(self.exe)
        if not d or is_under(K(d), K(WINDIR)):
            return None
        best = None
        cur = d
        while True:
            ck = K(cur)
            parent = os.path.dirname(cur)
            if ck in BASE_KEYS or parent == cur:
                break
            if self.name_matches(os.path.basename(cur)):
                best = cur
            cur = parent
        if best:
            return best
        # exe лежит в bin/x64/версии — поднимаемся на уровень выше
        cur = d
        while (os.path.basename(cur).lower() in SUBDIR_NAMES or VERSION_RE.match(os.path.basename(cur))) \
                and K(os.path.dirname(cur)) not in BASE_KEYS and os.path.dirname(cur) != cur:
            cur = os.path.dirname(cur)
        return cur if K(cur) not in BASE_KEYS else d

    def _new_proc(self, path, name=None):
        return {"path": path, "name": name or os.path.basename(path), "pids": set(), "alive": set(),
                "cmdlines": [], "cwd": set(), "denied": False}

    # ---- регистрация путей ------------------------------------------------
    def _isdir_cached(self, p):
        k = p.lower()
        v = self._isdir.get(k)
        if v is None:
            if len(self._isdir) >= 8192:
                self._isdir.clear()
            v = os.path.isdir(p)
            self._isdir[k] = v
        return v

    def _check_owned_component(self, path):
        """Если какая-то часть пути совпадает с именем приложения — это «своя» папка."""
        cur = path
        found = None
        while True:
            parent = os.path.dirname(cur)
            if parent == cur:
                break
            if self.name_matches(os.path.basename(cur)) and K(cur) not in BASE_KEYS:
                found = cur
            cur = parent
        if found:
            k = K(found)
            if k not in self.owned_roots and not is_under(k, K(WINDIR)):
                self.owned_roots[k] = found

    def add_dir(self, path, source, proc=None, file=None):
        if not path:
            return
        path = os.path.normpath(winapi._strip_prefix(path))
        key = K(path)
        rec = self.folders.get(key)
        if rec is None:
            rec = FolderRec(path, key, self.scan_no)
            self.folders[key] = rec
            self._check_owned_component(path)
        rec.sources.add(source)
        rec.last_scan = self.scan_no
        if proc:
            rec.procs.add(proc)
        if file and len(rec.files) < 400 and file not in rec.files:
            rec.files.add(file)
            rec.file_count = len(rec.files)

    def add_path(self, path, source, proc=None, assume_file=False):
        if not path or len(path) < 3:
            return
        if not assume_file and self._isdir_cached(path):
            self.add_dir(path, source, proc)
        else:
            self.add_dir(os.path.dirname(path), source, proc, os.path.basename(path))

    # ---- статический поиск (имена, реестр, ярлыки) -------------------------
    def static_scan(self):
        if self.static_done:
            return
        self.static_done = True
        if self.install_root:
            self.add_dir(self.install_root, "install")
        if os.path.exists(self.exe):
            self.add_path(self.exe, "exe", self.app_key, assume_file=True)
        if self.tokens:
            self._scan_names()
            self._scan_registry()
            self._scan_shortcuts()

    def _scan_names(self):
        depth2 = [APPDATA, LOCALAPPDATA, LOCALLOW, PROGRAMDATA, PROGRAMFILES, PROGRAMFILES86,
                  os.path.join(LOCALAPPDATA, "Programs")]
        depth1 = [USERPROFILE, os.path.join(USERPROFILE, "Documents"), os.path.join(USERPROFILE, "Saved Games"),
                  TEMP, os.path.join(PROGRAMFILES, "Common Files"), os.path.join(PROGRAMFILES86, "Common Files"),
                  os.path.join(APPDATA, "Microsoft", "Windows", "Start Menu", "Programs"),
                  os.path.join(PROGRAMDATA, "Microsoft", "Windows", "Start Menu", "Programs"), PUBLIC]
        seen = set()

        def entries(d):
            try:
                with os.scandir(d) as it:
                    return [e for e in it if e.is_dir(follow_symlinks=False)]
            except OSError:
                return []

        for base in depth2 + depth1:
            if K(base) in seen or not os.path.isdir(base):
                continue
            seen.add(K(base))
            for e in entries(base):
                if self.name_matches(e.name):
                    self._add_owned(e.path, "name")
                elif base in depth2 or (base == USERPROFILE and e.name.startswith(".")):
                    if K(e.path) in BASE_KEYS:
                        continue
                    for e2 in entries(e.path):
                        if self.name_matches(e2.name):
                            self._add_owned(e2.path, "name")
        # UWP-пакеты: имя семейства содержит имя приложения
        pk = os.path.join(LOCALAPPDATA, "Packages")
        long_tokens = [t for t in self.tokens if len(t) >= 5]
        if long_tokens:
            for e in entries(pk):
                n = norm_name(e.name)
                if any(t in n for t in long_tokens):
                    self._add_owned(e.path, "name")

    def _add_owned(self, path, source):
        path = os.path.normpath(winapi._strip_prefix(path))
        k = K(path)
        if not is_under(k, K(WINDIR)):
            self.owned_roots.setdefault(k, path)
        self.add_dir(path, source)

    def _scan_registry(self):
        install_k = K(self.install_root) if self.install_root else None
        exe_dir_k = K(os.path.dirname(self.exe))
        uninstall = [
            (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall", "HKCU"),
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", "HKLM"),
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall", "HKLM"),
        ]

        def val(h, name):
            try:
                v = winreg.QueryValueEx(h, name)[0]
                return v if isinstance(v, str) else None
            except OSError:
                return None

        def path_of(s):
            if not s:
                return None
            s = os.path.expandvars(s.strip())
            if s.startswith('"'):
                s = s[1:].split('"', 1)[0]
            else:
                m = re.match(r"^(.*?\.exe)", s, re.I)
                s = m.group(1) if m else s.split(",")[0]
            return s.strip() or None

        for hive, sub, hname in uninstall:
            try:
                root = winreg.OpenKey(hive, sub)
            except OSError:
                continue
            with root:
                i = 0
                while True:
                    try:
                        name = winreg.EnumKey(root, i)
                    except OSError:
                        break
                    i += 1
                    try:
                        h = winreg.OpenKey(root, name)
                    except OSError:
                        continue
                    with h:
                        disp = val(h, "DisplayName") or ""
                        loc = val(h, "InstallLocation")
                        icon = path_of(val(h, "DisplayIcon"))
                        unin = path_of(val(h, "UninstallString"))
                        related = False
                        for p in (loc, icon, unin):
                            if not p:
                                continue
                            pk = K(p)
                            if pk == self.exe_key or (install_k and is_under(pk, install_k)) or is_under(pk, exe_dir_k):
                                related = True
                        if not related and (norm_name(disp) in self.tokens or self.name_matches(name)):
                            related = True
                        if not related:
                            continue
                        self.registry.setdefault(f"{hname}\\{sub}\\{name}", set()).add("uninstall")
                        if loc and os.path.isdir(os.path.expandvars(loc)):
                            self._add_owned(os.path.expandvars(loc), "registry")
                        for p in (icon, unin):
                            if p and os.path.exists(p):
                                self.add_path(p, "registry")

        # Ветки настроек HK??\Software\<Имя> и HK??\Software\<Компания>\<Имя>
        soft = [(winreg.HKEY_CURRENT_USER, "Software", "HKCU"), (winreg.HKEY_LOCAL_MACHINE, "SOFTWARE", "HKLM"),
                (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node", "HKLM")]

        def subkeys(hive, path):
            try:
                with winreg.OpenKey(hive, path) as h:
                    out, i = [], 0
                    while True:
                        try:
                            out.append(winreg.EnumKey(h, i))
                        except OSError:
                            return out
                        i += 1
            except OSError:
                return []

        for hive, sub, hname in soft:
            for k1 in subkeys(hive, sub):
                if k1.lower() in ("classes", "microsoft", "policies", "wow6432node"):
                    continue
                if self.name_matches(k1):
                    self.registry.setdefault(f"{hname}\\{sub}\\{k1}", set()).add("settings")
                    continue
                kids = subkeys(hive, f"{sub}\\{k1}")
                if (self.company and norm_name(k1) == self.company) or len(kids) < 60:
                    for k2 in kids:
                        if self.name_matches(k2):
                            self.registry.setdefault(f"{hname}\\{sub}\\{k1}\\{k2}", set()).add("settings")

    def _scan_shortcuts(self):
        roots = [os.path.join(APPDATA, r"Microsoft\Windows\Start Menu"),
                 os.path.join(PROGRAMDATA, r"Microsoft\Windows\Start Menu"),
                 os.path.join(USERPROFILE, "Desktop"), os.path.join(PUBLIC, "Desktop"),
                 os.path.join(APPDATA, r"Microsoft\Internet Explorer\Quick Launch")]
        needle = self.exe.lower()
        for r in roots:
            for dirpath, _dirs, files in os.walk(r):
                for f in files:
                    if not f.lower().endswith(".lnk"):
                        continue
                    p = os.path.join(dirpath, f)
                    try:
                        with open(p, "rb") as fh:
                            data = fh.read(1 << 16)
                    except OSError:
                        continue
                    if (needle in data.decode("utf-16-le", "ignore").lower()
                            or needle in data[1:].decode("utf-16-le", "ignore").lower()
                            or needle in data.decode("mbcs", "ignore").lower()):
                        self.add_path(p, "shortcut", assume_file=True)

    # ---- динамический скан (запущенные процессы) ----------------------------
    def runtime_scan(self):
        self.scan_no += 1
        procs = winapi.list_processes()
        by_pid = {p["pid"]: p for p in procs}
        children = defaultdict(list)
        for p in procs:
            if p["ppid"] != p["pid"]:
                children[p["ppid"]].append(p["pid"])
        paths = {}

        def img(pid):
            if pid not in paths:
                paths[pid] = winapi.process_image_path(pid)
            return paths[pid]

        install_k = K(self.install_root) if self.install_root else None
        exe_name = os.path.basename(self.exe).lower()
        roots = []
        for p in procs:
            if p["name"].lower() != exe_name and not install_k:
                continue
            ip = img(p["pid"])
            if not ip:
                continue
            ik = K(ip)
            if ik == self.exe_key or (install_k and is_under(ik, install_k)):
                roots.append(p["pid"])

        # дерево потомков (с проверкой времени старта против повторного использования PID)
        ctime = {}

        def ct(pid):
            if pid not in ctime:
                ctime[pid] = winapi.process_create_time(pid)
            return ctime[pid]

        tree = {}
        stack = list(roots)
        for r in roots:
            tree[r] = None
        while stack:
            pid = stack.pop()
            for c in children.get(pid, []):
                if c in tree:
                    continue
                pc, cc = ct(pid), ct(c)
                if pc and cc and cc + 1 < pc:
                    continue
                tree[c] = pid
                stack.append(c)
        # родитель корневого процесса, если это тоже процесс приложения
        for r in roots:
            pp = by_pid[r]["ppid"]
            if pp in tree and tree[r] is None and pp != r:
                tree[r] = pp

        alive = set(tree)
        self.alive_pids = alive
        for pr in self.procs.values():
            pr["alive"] = set()

        pid_proc = {}
        for pid in tree:
            ip = img(pid)
            name = by_pid[pid]["name"]
            pkey = "proc:" + (K(ip) if ip else "name:" + name.lower())
            pr = self.procs.get(pkey)
            if pr is None:
                pr = self._new_proc(ip or name, name)
                self.procs[pkey] = pr
            pr["pids"].add(pid)
            pr["alive"].add(pid)
            pid_proc[pid] = pkey
            if ip:
                self.add_path(ip, "exe", pkey, assume_file=True)
        for pid, parent in tree.items():
            if parent is not None and parent in pid_proc and pid_proc[parent] != pid_proc[pid]:
                self.spawn.add((pid_proc[parent], pid_proc[pid]))

        new_pids = {pid for pid in tree if pid not in self.seen_pids}
        self.seen_pids |= set(tree)

        for pid in tree:
            pkey = pid_proc[pid]
            pr = self.procs[pkey]
            mods = winapi.process_modules(pid)
            if not mods and pid in new_pids:
                pr["denied"] = True
            for m in mods:
                self.add_path(m, "module", pkey, assume_file=True)
            if pid in new_pids or self.scan_no % 5 == 0:
                cwd, cmd = winapi.process_peb_info(pid)
                if cwd:
                    pr["cwd"].add(cwd.rstrip("\\") or cwd)
                    self.add_dir(cwd, "cwd", pkey)
                if cmd:
                    if len(pr["cmdlines"]) < 8 and cmd not in pr["cmdlines"]:
                        pr["cmdlines"].append(cmd)
                    for p in extract_paths(cmd):
                        if K(p) != K(pr["path"]):
                            self.add_path(p, "cmdline", pkey)

        files, denied = winapi.open_files(tree.keys())
        self.denied |= denied
        for pid, fs in files.items():
            for f in fs:
                self.add_path(f, "handle", pid_proc[pid])
        return len(tree)

    # ---- граф ---------------------------------------------------------------
    def category(self, key):
        for rk in self.owned_roots:
            if is_under(key, rk):
                return "owned"
        if is_under(key, K(WINDIR)):
            return "system"
        if is_under(key, K(TEMP)):
            return "temp"
        return "shared"

    def build_graph(self, hide=()):
        hide = set(hide)
        recs = {}
        for k, r in self.folders.items():
            c = self.category(k)
            if c in hide:
                continue
            recs[k] = (r, c)

        # сжатое дерево: оставляем затронутые папки, развилки и корни дисков
        branches = defaultdict(set)
        orig = {}
        for k, (r, _c) in recs.items():
            orig[k] = r.path
            cur = k
            while True:
                parent = os.path.dirname(cur)
                if parent == cur:
                    break
                branches[parent].add(cur)
                orig.setdefault(parent, r.path[:len(parent)])
                cur = parent
        included = set(recs)
        for a, ch in branches.items():
            if len(ch) >= 2 or os.path.dirname(a) == a:
                included.add(a)
        for rk in self.owned_roots:
            if rk in branches and self.category(rk) not in hide:
                included.add(rk)
                orig.setdefault(rk, self.owned_roots[rk])

        def parent_of(k):
            cur = k
            while True:
                p = os.path.dirname(cur)
                if p == cur:
                    return None
                if p in included:
                    return p
                cur = p

        nodes, edges = [], []
        latest = self.scan_no
        par = {}
        for k in included:
            p = parent_of(k)
            par[k] = p
            path = orig.get(k, k)
            if k in self.owned_roots:
                # у корней данных показываем 2 последних уровня: «Roaming\Antigravity», «.gemini\antigravity»
                label = "\\".join(path.rstrip("\\").split("\\")[-2:])
            elif p:
                label = path[len(orig.get(p, p)):].lstrip("\\") or path
            else:
                label = path if path.endswith("\\") else path + "\\"
            rec = recs.get(k)
            if rec:
                r, c = rec
                nodes.append({
                    "id": k, "type": "folder", "label": label, "path": r.path, "cat": c, "touched": True,
                    "sources": sorted(r.sources), "files": sorted(r.files)[:60], "fileCount": r.file_count,
                    "procs": sorted({self.procs[x]["name"] for x in r.procs if x in self.procs}),
                    "ownedRoot": k in self.owned_roots, "new": r.first_scan == latest and latest > 1,
                })
            else:
                c = self.category(k)
                nodes.append({"id": k, "type": "folder", "label": label, "path": path,
                              "cat": "owned" if c == "owned" else "path", "touched": False, "sources": [],
                              "files": [], "fileCount": 0, "procs": [], "ownedRoot": k in self.owned_roots,
                              "new": False})
            if p:
                edges.append({"s": p, "t": k, "kind": "tree"})

        # процессы
        used_procs = set()
        for pk, pr in self.procs.items():
            if pk != self.app_key and not pr["pids"]:
                continue
            used_procs.add(pk)
            nodes.append({
                "id": pk, "type": "app" if pk == self.app_key else "proc", "label": pr["name"],
                "path": pr["path"], "cat": "app" if pk == self.app_key else "proc",
                "pidsAlive": sorted(pr["alive"]), "pidsTotal": len(pr["pids"]),
                "cmdlines": pr["cmdlines"], "cwd": sorted(pr["cwd"]), "denied": pr["denied"],
                "info": self.info if pk == self.app_key else winapi.version_info(pr["path"]),
            })
        for a, b in self.spawn:
            if a in used_procs and b in used_procs:
                edges.append({"s": a, "t": b, "kind": "spawn"})
        if self.app_key in used_procs:
            for pk in used_procs:
                if pk != self.app_key and not any(e["t"] == pk for e in edges if e["kind"] == "spawn"):
                    edges.append({"s": self.app_key, "t": pk, "kind": "spawn"})

        # связи процесс -> папка (только верхние затронутые, чтобы не загромождать)
        by_proc = defaultdict(set)
        static_dirs = set()
        for k, (r, _c) in recs.items():
            for pk in r.procs:
                by_proc[pk].add(k)
            if r.sources & {"name", "registry", "shortcut", "install"}:
                static_dirs.add(k)

        def top_only(keys):
            out = []
            for k in keys:
                cur, ok = k, True
                while True:
                    p = par.get(cur)
                    if p is None:
                        break
                    if p in keys:
                        ok = False
                        break
                    cur = p
                if ok:
                    out.append(k)
            return out

        for pk, keys in by_proc.items():
            if pk in used_procs:
                for k in top_only(keys):
                    edges.append({"s": pk, "t": k, "kind": "access"})
        for k in top_only(static_dirs):
            edges.append({"s": self.app_key, "t": k, "kind": "static"})

        for rp, srcs in self.registry.items():
            rid = "reg:" + rp.lower()
            nodes.append({"id": rid, "type": "reg", "label": rp.split("\\")[-1], "path": rp, "cat": "registry",
                          "sources": sorted(srcs)})
            edges.append({"s": self.app_key, "t": rid, "kind": "static"})

        counts = defaultdict(int)
        for k, (r, c) in recs.items():
            counts[c] += 1
        all_counts = defaultdict(int)
        for k in self.folders:
            all_counts[self.category(k)] += 1
        return {
            "nodes": nodes, "edges": edges,
            "summary": {
                "exe": self.exe, "info": self.info, "tokens": self.tokens, "installRoot": self.install_root,
                "ownedRoots": sorted(self.owned_roots.values(), key=str.lower), "counts": dict(counts),
                "allCounts": dict(all_counts), "folders": len(self.folders), "scan": self.scan_no,
                "alive": len(self.alive_pids), "denied": len(self.denied),
                "registry": len(self.registry), "processes": len(used_procs),
            },
        }


_PATH_START = re.compile(r"(?<![A-Za-z])[A-Za-z]:[\\/]")


def extract_paths(cmd):
    """Достаёт существующие пути из командной строки."""
    out = set()
    for m in _PATH_START.finditer(cmd):
        rest = re.split(r"[\"'\r\n\t|<>*?]", cmd[m.start():], maxsplit=1)[0][:1024]
        ends = sorted({len(rest)} | {i for i, ch in enumerate(rest) if ch in " ,;="}, reverse=True)
        for e in ends[:40]:
            p = rest[:e].rstrip(" \\/")
            if len(p) >= 3 and os.path.exists(p):
                out.add(os.path.normpath(p))
                break
    return out


# ----------------------------------------------------------------------------
def running_apps():
    """Запущенные процессы, сгруппированные по exe."""
    procs = winapi.list_processes()
    try:
        windowed = winapi.pids_with_windows()
    except Exception:
        windowed = set()
    groups = {}
    me = os.getpid()
    for p in procs:
        if p["pid"] in (0, 4, me):
            continue
        ip = winapi.process_image_path(p["pid"])
        if not ip:
            continue
        k = ip.lower()
        g = groups.get(k)
        if g is None:
            info = winapi.version_info(ip)
            g = groups[k] = {"exe": ip, "name": p["name"], "count": 0, "windowed": False,
                             "title": info.get("FileDescription") or info.get("ProductName") or "",
                             "company": info.get("CompanyName", ""),
                             "system": is_under(K(ip), K(WINDIR))}
        g["count"] += 1
        if p["pid"] in windowed:
            g["windowed"] = True
    return sorted(groups.values(), key=lambda g: (not g["windowed"], g["system"], g["name"].lower()))


def folder_size(path, budget=6.0):
    t0 = time.time()
    total, files, dirs, partial = 0, 0, 0, False
    stack = [path]
    while stack:
        if time.time() - t0 > budget:
            partial = True
            break
        d = stack.pop()
        try:
            with os.scandir(d) as it:
                for e in it:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            dirs += 1
                            stack.append(e.path)
                        else:
                            files += 1
                            total += e.stat(follow_symlinks=False).st_size
                    except OSError:
                        pass
        except OSError:
            pass
    return {"bytes": total, "files": files, "dirs": dirs, "partial": partial}

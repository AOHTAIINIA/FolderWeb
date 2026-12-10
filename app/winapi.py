"""Низкоуровневый доступ к Windows API через ctypes (без внешних зависимостей).

Умеет:
  * перечислять процессы (pid, ppid, имя, полный путь к exe);
  * получать загруженные модули (DLL) процесса;
  * читать командную строку и текущую папку процесса (PEB);
  * находить открытые файлы процесса (дескрипторы);
  * читать VersionInfo у exe (компания, продукт, описание);
  * определять процессы с видимыми окнами.
"""
import ctypes
import ctypes.wintypes as wt
import msvcrt
import os
import struct
import tempfile
import threading
import zlib

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
ntdll = ctypes.WinDLL("ntdll")
user32 = ctypes.WinDLL("user32", use_last_error=True)
gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
shell32 = ctypes.WinDLL("shell32", use_last_error=True)
verdll = ctypes.WinDLL("version", use_last_error=True)

IS_64 = struct.calcsize("P") == 8
INVALID_HANDLE = ctypes.c_void_p(-1).value

TH32CS_SNAPPROCESS = 0x00000002
TH32CS_SNAPMODULE = 0x00000008
TH32CS_SNAPMODULE32 = 0x00000010

PROCESS_DUP_HANDLE = 0x0040
PROCESS_VM_READ = 0x0010
PROCESS_QUERY_INFORMATION = 0x0400
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
DUPLICATE_SAME_ACCESS = 0x2
FILE_TYPE_DISK = 0x0001

STATUS_INFO_LENGTH_MISMATCH = 0xC0000004
SystemExtendedHandleInformation = 64


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wt.DWORD),
        ("cntUsage", wt.DWORD),
        ("th32ProcessID", wt.DWORD),
        ("th32DefaultHeapID", ctypes.c_size_t),
        ("th32ModuleID", wt.DWORD),
        ("cntThreads", wt.DWORD),
        ("th32ParentProcessID", wt.DWORD),
        ("pcPriClassBase", ctypes.c_long),
        ("dwFlags", wt.DWORD),
        ("szExeFile", wt.WCHAR * 260),
    ]


class MODULEENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wt.DWORD),
        ("th32ModuleID", wt.DWORD),
        ("th32ProcessID", wt.DWORD),
        ("GlblcntUsage", wt.DWORD),
        ("ProccntUsage", wt.DWORD),
        ("modBaseAddr", ctypes.c_void_p),
        ("modBaseSize", wt.DWORD),
        ("hModule", ctypes.c_void_p),
        ("szModule", wt.WCHAR * 256),
        ("szExePath", wt.WCHAR * 260),
    ]


class PROCESS_BASIC_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("Reserved1", ctypes.c_void_p),
        ("PebBaseAddress", ctypes.c_void_p),
        ("Reserved2", ctypes.c_void_p * 2),
        ("UniqueProcessId", ctypes.c_void_p),
        ("Reserved3", ctypes.c_void_p),
    ]


# --- сигнатуры функций -------------------------------------------------------
k32.CreateToolhelp32Snapshot.argtypes = [wt.DWORD, wt.DWORD]
k32.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
k32.Process32FirstW.argtypes = [ctypes.c_void_p, ctypes.POINTER(PROCESSENTRY32W)]
k32.Process32NextW.argtypes = [ctypes.c_void_p, ctypes.POINTER(PROCESSENTRY32W)]
k32.Module32FirstW.argtypes = [ctypes.c_void_p, ctypes.POINTER(MODULEENTRY32W)]
k32.Module32NextW.argtypes = [ctypes.c_void_p, ctypes.POINTER(MODULEENTRY32W)]
k32.CloseHandle.argtypes = [ctypes.c_void_p]
k32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
k32.OpenProcess.restype = ctypes.c_void_p
k32.QueryFullProcessImageNameW.argtypes = [ctypes.c_void_p, wt.DWORD, wt.LPWSTR, ctypes.POINTER(wt.DWORD)]
k32.GetCurrentProcess.restype = ctypes.c_void_p
k32.DuplicateHandle.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                                ctypes.POINTER(ctypes.c_void_p), wt.DWORD, wt.BOOL, wt.DWORD]
k32.GetFileType.argtypes = [ctypes.c_void_p]
k32.GetFileType.restype = wt.DWORD
k32.GetFinalPathNameByHandleW.argtypes = [ctypes.c_void_p, wt.LPWSTR, wt.DWORD, wt.DWORD]
k32.GetFinalPathNameByHandleW.restype = wt.DWORD
k32.ReadProcessMemory.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                                  ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
k32.IsWow64Process.argtypes = [ctypes.c_void_p, ctypes.POINTER(wt.BOOL)]
k32.GetProcessTimes.argtypes = [ctypes.c_void_p] + [ctypes.POINTER(wt.FILETIME)] * 4

ntdll.NtQuerySystemInformation.argtypes = [wt.ULONG, ctypes.c_void_p, wt.ULONG, ctypes.POINTER(wt.ULONG)]
ntdll.NtQuerySystemInformation.restype = ctypes.c_ulong
ntdll.NtQueryInformationProcess.argtypes = [ctypes.c_void_p, wt.ULONG, ctypes.c_void_p, wt.ULONG,
                                            ctypes.POINTER(wt.ULONG)]
ntdll.NtQueryInformationProcess.restype = ctypes.c_ulong

verdll.GetFileVersionInfoSizeW.argtypes = [wt.LPCWSTR, ctypes.POINTER(wt.DWORD)]
verdll.GetFileVersionInfoW.argtypes = [wt.LPCWSTR, wt.DWORD, wt.DWORD, ctypes.c_void_p]
verdll.VerQueryValueW.argtypes = [ctypes.c_void_p, wt.LPCWSTR, ctypes.POINTER(ctypes.c_void_p),
                                  ctypes.POINTER(wt.UINT)]

WNDENUMPROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
user32.EnumWindows.argtypes = [WNDENUMPROC, wt.LPARAM]
user32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
user32.IsWindowVisible.argtypes = [wt.HWND]
user32.GetWindowTextLengthW.argtypes = [wt.HWND]
user32.GetWindow.argtypes = [wt.HWND, wt.UINT]
user32.GetWindow.restype = wt.HWND


def _strip_prefix(p):
    if p.startswith("\\\\?\\UNC\\"):
        return "\\\\" + p[8:]
    if p.startswith("\\\\?\\"):
        return p[4:]
    return p


# --- процессы ----------------------------------------------------------------
def list_processes():
    """[{pid, ppid, name}] через Toolhelp snapshot."""
    snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if not snap or snap == INVALID_HANDLE:
        return []
    out = []
    try:
        e = PROCESSENTRY32W()
        e.dwSize = ctypes.sizeof(e)
        ok = k32.Process32FirstW(snap, ctypes.byref(e))
        while ok:
            out.append({"pid": e.th32ProcessID, "ppid": e.th32ParentProcessID, "name": e.szExeFile})
            ok = k32.Process32NextW(snap, ctypes.byref(e))
    finally:
        k32.CloseHandle(snap)
    return out


def process_image_path(pid):
    h = k32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not h:
        return None
    try:
        size = wt.DWORD(32768)
        buf = ctypes.create_unicode_buffer(size.value)
        if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
            return buf.value
        return None
    finally:
        k32.CloseHandle(h)


def process_create_time(pid):
    h = k32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not h:
        return None
    try:
        c, e, kt, ut = wt.FILETIME(), wt.FILETIME(), wt.FILETIME(), wt.FILETIME()
        if k32.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(e), ctypes.byref(kt), ctypes.byref(ut)):
            ft = (c.dwHighDateTime << 32) | c.dwLowDateTime
            return ft / 10_000_000 - 11644473600  # -> unix time
        return None
    finally:
        k32.CloseHandle(h)


def process_modules(pid):
    """Список полных путей загруженных модулей (exe + dll)."""
    snap = None
    for _ in range(5):  # ERROR_BAD_LENGTH бывает временно
        snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPMODULE | TH32CS_SNAPMODULE32, pid)
        if snap and snap != INVALID_HANDLE:
            break
        if ctypes.get_last_error() != 24:
            return []
    if not snap or snap == INVALID_HANDLE:
        return []
    out = []
    try:
        m = MODULEENTRY32W()
        m.dwSize = ctypes.sizeof(m)
        ok = k32.Module32FirstW(snap, ctypes.byref(m))
        while ok:
            out.append(m.szExePath)
            ok = k32.Module32NextW(snap, ctypes.byref(m))
    finally:
        k32.CloseHandle(snap)
    return out


# --- PEB: командная строка и текущая папка ---------------------------------
def _read(h, addr, size):
    buf = ctypes.create_string_buffer(size)
    n = ctypes.c_size_t(0)
    if not addr or not k32.ReadProcessMemory(h, ctypes.c_void_p(addr), buf, size, ctypes.byref(n)):
        return None
    return buf.raw[: n.value]


def _read_ustr(h, length, addr):
    if not length or not addr or length > 65534:
        return ""
    raw = _read(h, addr, length)
    return raw.decode("utf-16-le", "replace") if raw else ""


def process_peb_info(pid):
    """(cwd, cmdline) или (None, None)."""
    if not IS_64:
        return None, None
    h = k32.OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, False, pid)
    if not h:
        h = k32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, False, pid)
    if not h:
        return None, None
    try:
        wow = wt.BOOL(False)
        k32.IsWow64Process(h, ctypes.byref(wow))
        if wow.value:
            peb32 = ctypes.c_void_p(0)
            if ntdll.NtQueryInformationProcess(h, 26, ctypes.byref(peb32), ctypes.sizeof(peb32), None) != 0:
                return None, None
            raw = _read(h, peb32.value, 0x14)
            if not raw or len(raw) < 0x14:
                return None, None
            params = struct.unpack_from("<I", raw, 0x10)[0]
            raw = _read(h, params, 0x48)
            if not raw or len(raw) < 0x48:
                return None, None
            cwd_len, = struct.unpack_from("<H", raw, 0x24)
            cwd_buf, = struct.unpack_from("<I", raw, 0x28)
            cmd_len, = struct.unpack_from("<H", raw, 0x40)
            cmd_buf, = struct.unpack_from("<I", raw, 0x44)
        else:
            pbi = PROCESS_BASIC_INFORMATION()
            if ntdll.NtQueryInformationProcess(h, 0, ctypes.byref(pbi), ctypes.sizeof(pbi), None) != 0:
                return None, None
            raw = _read(h, pbi.PebBaseAddress, 0x28)
            if not raw or len(raw) < 0x28:
                return None, None
            params = struct.unpack_from("<Q", raw, 0x20)[0]
            raw = _read(h, params, 0x80)
            if not raw or len(raw) < 0x80:
                return None, None
            cwd_len, = struct.unpack_from("<H", raw, 0x38)
            cwd_buf, = struct.unpack_from("<Q", raw, 0x40)
            cmd_len, = struct.unpack_from("<H", raw, 0x70)
            cmd_buf, = struct.unpack_from("<Q", raw, 0x78)
        return _read_ustr(h, cwd_len, cwd_buf) or None, _read_ustr(h, cmd_len, cmd_buf) or None
    except Exception:
        return None, None
    finally:
        k32.CloseHandle(h)


# --- открытые файлы ----------------------------------------------------------
_file_type_index = None


def _system_handles():
    """Возвращает bytes таблицы дескрипторов и их количество."""
    size = 1 << 22
    while size < (1 << 30):
        buf = ctypes.create_string_buffer(size)
        need = wt.ULONG(0)
        st = ntdll.NtQuerySystemInformation(SystemExtendedHandleInformation, buf, size, ctypes.byref(need))
        if st == STATUS_INFO_LENGTH_MISMATCH:
            size = max(size * 2, need.value + (1 << 20))
            continue
        if st != 0:
            return None, 0
        count = struct.unpack_from("<Q" if IS_64 else "<I", buf, 0)[0]
        return buf, count
    return None, 0


_ENTRY_FMT = "<QQQIHHII" if IS_64 else "<IIIIHHII"
_ENTRY_SIZE = struct.calcsize(_ENTRY_FMT)
_HDR_SIZE = 16 if IS_64 else 8


def _iter_entries(buf, count):
    mv = memoryview(buf)[_HDR_SIZE:_HDR_SIZE + count * _ENTRY_SIZE]
    return struct.iter_unpack(_ENTRY_FMT, mv)


def _detect_file_type_index():
    global _file_type_index
    if _file_type_index is not None:
        return _file_type_index
    fd, tmp = tempfile.mkstemp(prefix="fw_probe_")
    try:
        my_handle = msvcrt.get_osfhandle(fd)
        my_pid = os.getpid()
        buf, count = _system_handles()
        if buf is None:
            return None
        for _obj, pid, hv, _acc, _cb, tidx, _attr, _r in _iter_entries(buf, count):
            if pid == my_pid and hv == my_handle:
                _file_type_index = tidx
                break
    finally:
        os.close(fd)
        try:
            os.remove(tmp)
        except OSError:
            pass
    return _file_type_index


def open_files(pids, timeout=10.0):
    """{pid: set(путей)} открытых файлов на диске. Плюс множество pid без доступа."""
    pids = set(pids)
    result = {p: set() for p in pids}
    denied = set()
    tidx = _detect_file_type_index()
    buf, count = _system_handles()
    if buf is None or tidx is None:
        return result, denied

    by_pid = {}
    for _obj, pid, hv, _acc, _cb, ti, _attr, _r in _iter_entries(buf, count):
        if ti == tidx and pid in pids:
            by_pid.setdefault(pid, []).append(hv)
    del buf

    res_lock = threading.Lock()

    def worker():
        me = k32.GetCurrentProcess()
        pathbuf = ctypes.create_unicode_buffer(4096)
        for pid, handles in by_pid.items():
            hp = k32.OpenProcess(PROCESS_DUP_HANDLE, False, pid)
            if not hp:
                with res_lock:
                    denied.add(pid)
                continue
            try:
                found = []
                for hv in handles:
                    dup = ctypes.c_void_p(0)
                    if not k32.DuplicateHandle(hp, ctypes.c_void_p(hv), me, ctypes.byref(dup), 0, False,
                                               DUPLICATE_SAME_ACCESS):
                        continue
                    try:
                        if k32.GetFileType(dup) != FILE_TYPE_DISK:
                            continue
                        n = k32.GetFinalPathNameByHandleW(dup, pathbuf, 4096, 0)
                        if 0 < n < 4096:
                            found.append(_strip_prefix(pathbuf.value))
                    finally:
                        k32.CloseHandle(dup)
                if found:
                    with res_lock:
                        result[pid].update(found)
            finally:
                k32.CloseHandle(hp)

    t = threading.Thread(target=worker, daemon=True)
    t.start()
    t.join(timeout)
    with res_lock:
        return {p: set(s) for p, s in result.items()}, set(denied)


# --- VersionInfo -------------------------------------------------------------
_ver_cache = {}
_ver_lock = threading.Lock()


def _cache_put(cache, lock, key, value, limit):
    with lock:
        if len(cache) >= limit:
            cache.clear()
        cache[key] = value


def version_info(path):
    key = (path or "").lower()
    with _ver_lock:
        if key in _ver_cache:
            return _ver_cache[key]
    info = {}
    try:
        size = verdll.GetFileVersionInfoSizeW(path, None)
        if size:
            data = ctypes.create_string_buffer(size)
            if verdll.GetFileVersionInfoW(path, 0, size, data):
                ptr = ctypes.c_void_p()
                ln = wt.UINT()
                langs = []
                if verdll.VerQueryValueW(data, "\\VarFileInfo\\Translation", ctypes.byref(ptr), ctypes.byref(ln)) and ln.value:
                    arr = (ctypes.c_ushort * (ln.value // 2)).from_address(ptr.value)
                    for i in range(0, len(arr) - 1, 2):
                        langs.append("%04x%04x" % (arr[i], arr[i + 1]))
                langs += ["040904b0", "040904e4", "04090000", "041904b0", "000004b0"]
                for field in ("CompanyName", "ProductName", "FileDescription", "ProductVersion", "OriginalFilename"):
                    for lang in langs:
                        q = "\\StringFileInfo\\%s\\%s" % (lang, field)
                        if verdll.VerQueryValueW(data, q, ctypes.byref(ptr), ctypes.byref(ln)) and ln.value:
                            # строка нуль-терминирована; ln у некоторых файлов указан неверно
                            val = ctypes.wstring_at(ptr.value, min(ln.value, 512)).split("\x00", 1)[0].strip()
                            if val:
                                info[field] = val
                                break
    except Exception:
        pass
    _cache_put(_ver_cache, _ver_lock, key, info, 512)
    return info


# --- окна --------------------------------------------------------------------
def pids_with_windows():
    pids = set()

    @WNDENUMPROC
    def cb(hwnd, _lp):
        if user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd) > 0 \
                and not user32.GetWindow(hwnd, 4):  # GW_OWNER == 4 -> только окна верхнего уровня
            pid = wt.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            pids.add(pid.value)
        return True

    user32.EnumWindows(cb, 0)
    return pids


# --- иконки exe -> PNG -------------------------------------------------------
class _BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wt.DWORD),
        ("biWidth", wt.LONG),
        ("biHeight", wt.LONG),
        ("biPlanes", wt.WORD),
        ("biBitCount", wt.WORD),
        ("biCompression", wt.DWORD),
        ("biSizeImage", wt.DWORD),
        ("biXPelsPerMeter", wt.LONG),
        ("biYPelsPerMeter", wt.LONG),
        ("biClrUsed", wt.DWORD),
        ("biClrImportant", wt.DWORD),
    ]


user32.PrivateExtractIconsW.argtypes = [
    wt.LPCWSTR, ctypes.c_int, ctypes.c_int, ctypes.c_int,
    ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(wt.UINT), wt.UINT, wt.UINT,
]
user32.PrivateExtractIconsW.restype = wt.UINT
user32.DrawIconEx.argtypes = [
    ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_void_p,
    ctypes.c_int, ctypes.c_int, wt.UINT, ctypes.c_void_p, wt.UINT,
]
user32.DrawIconEx.restype = wt.BOOL
user32.DestroyIcon.argtypes = [ctypes.c_void_p]
user32.DestroyIcon.restype = wt.BOOL
shell32.ExtractIconExW.argtypes = [
    wt.LPCWSTR, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p),
    ctypes.POINTER(ctypes.c_void_p), wt.UINT,
]
shell32.ExtractIconExW.restype = wt.UINT
gdi32.CreateCompatibleDC.argtypes = [ctypes.c_void_p]
gdi32.CreateCompatibleDC.restype = ctypes.c_void_p
gdi32.DeleteDC.argtypes = [ctypes.c_void_p]
gdi32.CreateDIBSection.argtypes = [
    ctypes.c_void_p, ctypes.POINTER(_BITMAPINFOHEADER), wt.UINT,
    ctypes.POINTER(ctypes.c_void_p), ctypes.c_void_p, wt.DWORD,
]
gdi32.CreateDIBSection.restype = ctypes.c_void_p
gdi32.SelectObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
gdi32.SelectObject.restype = ctypes.c_void_p
gdi32.DeleteObject.argtypes = [ctypes.c_void_p]

_icon_cache = {}
_icon_lock = threading.Lock()


def _encode_rgba_png(size, rgba):
    stride = size * 4
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        rows.extend(rgba[y * stride:(y + 1) * stride])

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows), 6)) + chunk(b"IEND", b"")


def _extract_icon_raw(path, size):
    hicon = ctypes.c_void_p(0)
    icon_id = wt.UINT(0)
    n = user32.PrivateExtractIconsW(path, 0, size, size, ctypes.byref(hicon), ctypes.byref(icon_id), 1, 0)
    if not n or not hicon.value:
        n = shell32.ExtractIconExW(path, 0, ctypes.byref(hicon), None, 1)
    if not n or not hicon.value:
        return None
    hdc = hbmp = old = None
    try:
        hdc = gdi32.CreateCompatibleDC(None)
        if not hdc:
            return None
        bmi = _BITMAPINFOHEADER()
        bmi.biSize = ctypes.sizeof(bmi)
        bmi.biWidth = size
        bmi.biHeight = -size  # top-down
        bmi.biPlanes = 1
        bmi.biBitCount = 32
        bmi.biCompression = 0  # BI_RGB
        bits = ctypes.c_void_p(0)
        hbmp = gdi32.CreateDIBSection(hdc, ctypes.byref(bmi), 0, ctypes.byref(bits), None, 0)
        if not hbmp or not bits.value:
            return None
        old = gdi32.SelectObject(hdc, hbmp)
        total = size * size * 4
        ctypes.memset(bits, 0, total)
        if not user32.DrawIconEx(hdc, 0, 0, hicon, size, size, 0, None, 0x0003):  # DI_NORMAL
            return None
        bgra = bytearray(ctypes.string_at(bits, total))
        has_alpha = any(bgra[3::4])
        if not has_alpha:
            if not any(bgra):
                return None
            ctypes.memset(bits, 0xFF, total)
            user32.DrawIconEx(hdc, 0, 0, hicon, size, size, 0, None, 0x0001)  # DI_MASK
            mask = ctypes.string_at(bits, total)
            for i in range(0, total, 4):
                bgra[i + 3] = 255 - mask[i]
        else:
            premul = False
            exceeds = False
            for i in range(0, total, 4):
                a = bgra[i + 3]
                if 0 < a < 255:
                    if bgra[i] > a or bgra[i + 1] > a or bgra[i + 2] > a:
                        exceeds = True
                        break
                    premul = True
            if premul and not exceeds:
                for i in range(0, total, 4):
                    a = bgra[i + 3]
                    if 0 < a < 255:
                        bgra[i] = min(255, (bgra[i] * 255 + (a >> 1)) // a)
                        bgra[i + 1] = min(255, (bgra[i + 1] * 255 + (a >> 1)) // a)
                        bgra[i + 2] = min(255, (bgra[i + 2] * 255 + (a >> 1)) // a)
        # BGRA -> RGBA
        bgra[0::4], bgra[2::4] = bgra[2::4], bgra[0::4]
        return _encode_rgba_png(size, bgra)
    except Exception:
        return None
    finally:
        if hdc and old:
            gdi32.SelectObject(hdc, old)
        if hbmp:
            gdi32.DeleteObject(hbmp)
        if hdc:
            gdi32.DeleteDC(hdc)
        user32.DestroyIcon(hicon)


def extract_exe_icon_png(path, size=48):
    """Возвращает bytes PNG-иконки исполняемого файла или None, если встроенной иконки нет."""
    if not path:
        return None
    clean = os.path.normpath(_strip_prefix(path))
    ext = os.path.splitext(clean)[1].lower()
    if clean.startswith("\\\\") or ext not in (".exe", ".ico", ".dll") or not os.path.isfile(clean):
        return None
    key = (clean.lower(), size)
    with _icon_lock:
        if key in _icon_cache:
            return _icon_cache[key]
    png = _extract_icon_raw(clean, size)
    _cache_put(_icon_cache, _icon_lock, key, png, 256)
    return png


# --- оформление нативного окна Windows ---------------------------------------
user32.LoadImageW.argtypes = [wt.HINSTANCE, wt.LPCWSTR, wt.UINT, ctypes.c_int, ctypes.c_int, wt.UINT]
user32.LoadImageW.restype = ctypes.c_void_p
user32.SendMessageW.argtypes = [wt.HWND, wt.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
user32.SendMessageW.restype = ctypes.c_ssize_t
shell32.SetCurrentProcessExplicitAppUserModelID.argtypes = [wt.LPCWSTR]
shell32.SetCurrentProcessExplicitAppUserModelID.restype = ctypes.c_long

_window_icons = []


def set_app_user_model_id(app_id):
    try:
        shell32.SetCurrentProcessExplicitAppUserModelID(app_id)
    except Exception:
        pass


def set_window_icon(hwnd, ico_path):
    """Ставит маленькую и большую иконки окна из .ico файла, освобождая предыдущие HICON."""
    if not hwnd or not ico_path or not os.path.isfile(ico_path):
        return
    WM_SETICON, IMAGE_ICON, LR_LOADFROMFILE = 0x0080, 1, 0x0010
    fresh = []
    for kind, size in ((0, 16), (1, 48)):
        h = user32.LoadImageW(None, ico_path, IMAGE_ICON, size, size, LR_LOADFROMFILE)
        if h:
            user32.SendMessageW(int(hwnd), WM_SETICON, kind, int(h))
            fresh.append(h)
    if fresh:
        for old in _window_icons:
            user32.DestroyIcon(old)
        _window_icons[:] = fresh


def set_window_dark_titlebar(hwnd, dark):
    """Переключает цвет системного заголовка окна (Windows 10 1903+ и Windows 11)."""
    if not hwnd:
        return
    try:
        dwm = ctypes.WinDLL("dwmapi")
        dwm.DwmSetWindowAttribute.argtypes = [wt.HWND, wt.DWORD, ctypes.c_void_p, wt.DWORD]
        val = ctypes.c_int(1 if dark else 0)
        for attr in (20, 19):  # DWMWA_USE_IMMERSIVE_DARK_MODE (20 в Win10 2004+/Win11, 19 ранее)
            if dwm.DwmSetWindowAttribute(int(hwnd), attr, ctypes.byref(val), ctypes.sizeof(val)) == 0:
                break
    except Exception:
        pass


def system_prefers_dark():
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize") as h:
            return winreg.QueryValueEx(h, "AppsUseLightTheme")[0] == 0
    except OSError:
        return False

"""Project checks: Python syntax, i18n/docs parity across 8 locales, and UI style rules."""
import pathlib
import py_compile
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
EXPECTED_LANGS = ["ru", "en", "es", "pl", "uk", "zh", "ja", "ko"]
errors = []


def check_python():
    files = (
        list((ROOT / "app").glob("*.py"))
        + list((ROOT / "build").glob("*.py"))
        + list((ROOT / "scripts").glob("*.py"))
        + list((ROOT / "tests").glob("*.py"))
    )
    for f in sorted(files):
        try:
            py_compile.compile(str(f), doraise=True)
        except py_compile.PyCompileError as e:
            errors.append(f"py_compile failed for {f.relative_to(ROOT)}: {e}")


def _extract_block(text, start_pattern):
    m = re.search(start_pattern, text, re.M)
    if not m:
        return None
    i = m.end()
    depth = 1
    in_str = None
    esc = False
    while i < len(text) and depth > 0:
        ch = text[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == in_str:
                in_str = None
        else:
            if ch in ("'", '"', "`"):
                in_str = ch
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
        i += 1
    return text[m.end():i - 1]


def _top_keys(block):
    keys = set()
    depth = 0
    in_str = None
    esc = False
    line_start = True
    i = 0
    n = len(block)
    while i < n:
        ch = block[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == in_str:
                in_str = None
            i += 1
            continue
        if ch in ("'", '"', "`"):
            in_str = ch
            line_start = False
        elif ch == "{" or ch == "[":
            depth += 1
            line_start = False
        elif ch == "}" or ch == "]":
            depth -= 1
            line_start = False
        elif ch == "\n":
            line_start = True
        elif depth == 0 and (line_start or block[max(0, i - 1)] in ",{"):
            m = re.match(r"\s*([A-Za-z_][A-Za-z0-9_]*)\s*:", block[i:])
            if m:
                keys.add(m.group(1))
                i += m.end()
                line_start = False
                continue
            elif not ch.isspace():
                line_start = False
        i += 1
    return keys


def check_i18n():
    text = (ROOT / "app" / "static" / "i18n.js").read_text("utf-8")
    root = _extract_block(text, r"const\s+I18N\s*=\s*\{")
    if root is None:
        errors.append("i18n.js: I18N object not found")
        return
    base = None
    base_sub = {}
    for lang in EXPECTED_LANGS:
        blk = _extract_block(root, rf"^  {lang}:\s*\{{")
        if blk is None:
            errors.append(f"i18n.js: missing locale '{lang}'")
            continue
        ks = _top_keys(blk)
        if base is None:
            base = ks
        else:
            miss = sorted(base - ks)
            extra = sorted(ks - base)
            if miss:
                errors.append(f"i18n.js [{lang}]: missing keys {miss}")
            if extra:
                errors.append(f"i18n.js [{lang}]: extra keys {extra}")
        for sub in ("catNames", "catShort", "src"):
            sb = _extract_block(blk, rf"\b{sub}:\s*\{{")
            if sb is None:
                errors.append(f"i18n.js [{lang}]: missing '{sub}'")
                continue
            sk = _top_keys(sb)
            if sub not in base_sub:
                base_sub[sub] = sk
            else:
                if base_sub[sub] != sk:
                    errors.append(f"i18n.js [{lang}].{sub}: diff {sorted(base_sub[sub] ^ sk)}")


def check_docs():
    text = (ROOT / "app" / "static" / "docs.js").read_text("utf-8")
    root = _extract_block(text, r"const\s+DOCS\s*=\s*\{")
    if root is None:
        errors.append("docs.js: DOCS object not found")
        return
    for lang in EXPECTED_LANGS:
        blk = _extract_block(root, rf"^  {lang}:\s*\{{")
        if blk is None:
            errors.append(f"docs.js: missing locale '{lang}'")
            continue
        ks = _top_keys(blk)
        if ks != {"privacy", "terms"}:
            errors.append(f"docs.js [{lang}]: expected privacy and terms, got {sorted(ks)}")


def check_static_rules():
    rules = [
        ("emdash", r"[\u2013\u2014]"),
        ("emoji", r"[\U0001F300-\U0001FAFF\u2600-\u27BF]"),
        ("gradient", r"gradient\("),
        ("shadow", r"box-shadow|text-shadow|shadowBlur"),
        ("blur", r"backdrop-filter|blur\("),
        ("pure-white", r"#fff(?![0-9a-fA-F])|#ffffff|rgb\(255,\s*255,\s*255\)"),
        ("banned-font", r"\b(Inter|Geist|Grotesk)\b"),
        ("lucide", r"lucide"),
    ]
    for p in sorted((ROOT / "app" / "static").iterdir()):
        if not p.is_file():
            continue
        t = p.read_text("utf-8")
        for name, pat in rules:
            hits = re.findall(pat, t, re.I)
            if hits:
                errors.append(f"{p.name}: forbidden {name}: {hits[:5]}")


def check_changelog_version():
    main_py = (ROOT / "app" / "main.py").read_text("utf-8")
    m = re.search(r'^VERSION\s*=\s*"([^"]+)"', main_py, re.M)
    if not m:
        errors.append("main.py: VERSION constant not found")
        return
    ver = m.group(1)
    cl = (ROOT / "CHANGELOG.md").read_text("utf-8")
    if not re.search(rf"^## \[{re.escape(ver)}\]", cl, re.M):
        errors.append(f"CHANGELOG.md: missing heading for version [{ver}]")


def main():
    check_python()
    check_i18n()
    check_docs()
    check_static_rules()
    check_changelog_version()
    if errors:
        for e in errors:
            print("FAIL:", e)
        sys.exit(1)
    print(f"OK: syntax, {len(EXPECTED_LANGS)} locales, docs, and static UI rules passed.")


if __name__ == "__main__":
    main()

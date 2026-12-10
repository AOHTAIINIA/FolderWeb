# Contributing

Thank you for your interest in FolderWeb.

## Requirements
- Windows 10 or Windows 11 (64-bit)
- Python 3.10+ (standard library only for running from source)
- PyInstaller (`python -m pip install pyinstaller`) only for packaging `FolderWeb.exe`

## Project layout
- `app/winapi.py`: Win32 API calls via `ctypes` (processes, modules, PEB, open file handles, version info, embedded icon PNG extraction).
- `app/analyzer.py`: Static/runtime collection, ownership classification, and collapsed graph builder.
- `app/main.py`: Localhost-only HTTP server (`127.0.0.1`) with per-launch session token, PyInstaller bundle support, and browser launch.
- `app/static/index.html`, `style.css`, `app.js`: Frontend and Barnes-Hut force graph rendered on `<canvas>`.
- `app/static/i18n.js`: UI translations (`ru`, `en`, `es`, `pl`, `uk`, `zh`, `ja`, `ko`).
- `app/static/docs.js`: Localized Data Policy and Terms of Use modals.
- `build/`: Icon generator (`make_icon.py`), Windows version metadata, and `build_exe.bat`.
- `scripts/check.py`: Syntax, translation parity, and UI constraint checks.

## Adding or updating a translation
1. Add the locale entry to `LANGS` and a complete dictionary block to `I18N` in `app/static/i18n.js`.
2. Add matching `privacy` and `terms` entries in `app/static/docs.js`.
3. Run `python scripts/check.py` to confirm every key matches across all locales.

## Design rules
- Keep zero runtime dependencies outside the Python standard library and vanilla browser APIs.
- Preserve both light (warm paper) and dark (warm charcoal) themes with sharp corners (`border-radius: 0`), no drop shadows, no gradients, no backdrop blur, no neon colors, no emoji, and no em-dashes in UI text.

## Before opening a pull request
Run:
```powershell
python scripts/check.py
python -m unittest discover -s tests -v
```

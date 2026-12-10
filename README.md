# FolderWeb

[Русская версия](README.ru.md)

Windows utility that picks any running application or `.exe` file and renders an interactive map of every folder it owns or touches. Runs strictly locally with zero external runtime dependencies.

## Features
- Pick any running program, `.exe`, or `.lnk` shortcut.
- Combines static discovery (install root, folder name matches, `Uninstall` and `Software` registry keys, Start Menu/Desktop shortcuts) with live runtime inspection (child process tree, loaded DLLs, working directory and command line from PEB, open disk handles).
- Separates app-owned folders, shared/external folders, temporary folders, and Windows system paths.
- Extracts real application icons from `.exe` resources for the app list, header, details panel, and graph nodes.
- Watch mode rescans every 3 seconds and highlights newly accessed folders as you use the target app.
- Light (warm paper) and dark (warm charcoal) themes, persisted in the browser.
- Built-in translations for 8 languages: English, Russian, Spanish, Polish, Ukrainian, Simplified Chinese, Japanese, and Korean.
- Sortable table view, folder search, on-demand folder size calculation, PNG and JSON export, live self-analysis demo, and one-click elevation to administrator.

## Quick start
1. Download `FolderWeb.exe` from the [Releases](../../releases) page and double-click it.
2. Verify the download checksum against `SHA256SUMS.txt` if desired:
   ```powershell
   Get-FileHash .\FolderWeb.exe -Algorithm SHA256
   ```
3. To inspect elevated or system processes, use the "Restart as administrator" button inside the summary panel.

The UI opens in Microsoft Edge or Google Chrome app mode, or falls back to your default browser when neither is installed. When packaged as an `.exe`, the background server exits automatically shortly after the browser tab closes.

## Run from source
Requires Windows 10/11 (64-bit) and Python 3.10+.
- Run `run.bat` for normal mode.
- Run `run_admin.bat` for elevated inspection.
- Or run `python app/main.py` directly.

## Build standalone exe
```powershell
python -m pip install pyinstaller
.\build\build_exe.bat
```
The compiled binary is written to `dist\FolderWeb.exe`.

Before distributing your own release, update the `OWNER` details in `app/static/docs.js`.

## Checks
```powershell
python scripts/check.py
python -m unittest discover -s tests -v
```

## Creating a GitHub release
Pushing a tag matching `v*` triggers `.github/workflows/release.yml`, which runs `scripts/check.py`, builds `dist/FolderWeb.exe` on `windows-latest`, generates `SHA256SUMS.txt`, and publishes a GitHub Release automatically:
```powershell
git tag v1.2.0
git push origin v1.2.0
```

## Notes and privacy
- All analysis runs on your machine. The embedded HTTP server binds only to `127.0.0.1` and requires a random per-launch token on API requests.
- FolderWeb is read-only and never modifies or deletes files or registry keys.
- Ownership classification uses heuristics and may include false positives (for example, unrelated folders matching the executable name). Always inspect and back up before deleting folders manually.
- Unsigned PyInstaller binaries can trigger a Windows SmartScreen prompt on first run. Build from source or review the Actions build provenance if you prefer.

## License
[MIT](LICENSE)

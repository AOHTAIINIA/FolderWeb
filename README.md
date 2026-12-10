<p align="left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/logo-light.svg">
    <img alt="FolderWeb" src="assets/logo-light.svg" width="296">
  </picture>
</p>

[Русская версия](README.ru.md)

Windows desktop utility that picks any running application or `.exe` file and renders an interactive map of every folder it owns or touches. Runs strictly locally in its own window (powered by the built-in Microsoft Edge WebView2 runtime).

### Screenshots

**Dark theme (warm charcoal)**
![FolderWeb dark theme](assets/screenshot-dark.png)

**Grouped Tree view & details**
![FolderWeb tree view](assets/screenshot-tree.png)

**Light theme (warm paper)**
![FolderWeb light theme](assets/screenshot-light.png)

## Features
- Native Windows desktop window with custom title bar and taskbar icon, synced dark/light system frame, native Open/Save dialogs, and instant exit when closed (pass `--browser` to open in your web browser instead).
- Pick any running program, `.exe`, or `.lnk` shortcut.
- Combines static discovery (install root, folder name matches, `Uninstall` and `Software` registry keys, Start Menu/Desktop shortcuts) with live runtime inspection (child process tree, loaded DLLs, working directory and command line from PEB, open disk handles).
- Separates app-owned folders, shared/external folders, temporary folders, and Windows system paths.
- Extracts real application icons from `.exe` resources for the app list, header, details panel, and graph nodes.
- Watch mode rescans every 3 seconds and highlights newly accessed folders as you use the target app.
- Three synchronized views: interactive **Graph** (sectored force and concentric radial rings with label collision avoidance), grouped collapsible **Tree**, and sortable **List** with right-click context menu.
- Source filter (open files, loaded DLLs, install root, registry, shortcuts, command line, working dir) and unified search across folder paths, observed filenames, and process names.
- Batch **Measure all** sizing for app-owned roots with unique total (avoiding double counting nested roots), cached results across views, breadcrumbs, back-to-summary navigation, and collapsible details panel.
- **Running / Recent** tabs in the sidebar (stores the last 6 analyzed executables, theme, language, and layout in `%LOCALAPPDATA%\FolderWeb\prefs.json`).
- Built-in translations for 8 languages: English, Russian, Spanish, Polish, Ukrainian, Simplified Chinese, Japanese, and Korean.
- Sortable table view, folder search, on-demand folder size calculation, PNG and JSON export, live self-analysis demo, and one-click elevation to administrator.

## Quick start
1. Download `FolderWeb.exe` from the [Releases](https://github.com/AOHTAIINIA/FolderWeb/releases) page and double-click it. No Python installation is required.
2. Verify the download checksum against `SHA256SUMS.txt` if desired:
   ```powershell
   Get-FileHash .\FolderWeb.exe -Algorithm SHA256
   ```
3. To inspect elevated or system processes, use the "Restart as administrator" button inside the summary panel.

## Run from source
Requires Windows 10/11 (64-bit) and Python 3.10+.
```powershell
python -m pip install -r requirements.txt
python app/main.py
```
Or launch with `run.bat` / `run_admin.bat`. Without `pywebview` installed, it automatically falls back to your browser.

## Build standalone exe
```powershell
python -m pip install -r requirements.txt pyinstaller
.\build\build_exe.bat
```
The compiled binary is written to `dist\FolderWeb.exe`.

## Checks
```powershell
python scripts/check.py
python -m unittest discover -s tests -v
```

## Creating a GitHub release
Update `VERSION` in `app/main.py`, `build/version_info.txt`, and add a matching `## [X.Y.Z]` section to [CHANGELOG.md](CHANGELOG.md). Pushing tag `vX.Y.Z` triggers `.github/workflows/release.yml`, which runs all checks, builds `FolderWeb.exe`, generates `SHA256SUMS.txt`, copies the matching section of `CHANGELOG.md` into the release description, and publishes the GitHub Release:
```powershell
git tag v1.4.0
git push origin v1.4.0
```

## Notes and privacy
- All analysis runs on your machine. The internal HTTP server binds only to `127.0.0.1`, validates the `Host` header, enforces strict CSP (`script-src 'self'`), and requires a random per-launch token on API requests.
- FolderWeb is read-only and never modifies or deletes files or registry keys.
- Ownership classification uses heuristics and may include false positives (for example, unrelated folders matching the executable name). Always inspect and back up before deleting folders manually.
- Unsigned PyInstaller binaries can trigger a Windows SmartScreen prompt on first run.

## License
[MIT](LICENSE)

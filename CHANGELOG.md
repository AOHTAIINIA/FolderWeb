# Changelog

All notable changes to FolderWeb are documented in this file.

## [1.3.5] - 2026-12-10
### Added
- New round circular logo with anti-aliased edges and double orbital rings across `build/icon.ico`, adaptive `assets/logo-light.svg` / `assets/logo-dark.svg`, and the app header.
- Expanded security unit tests covering root-relative and drive-relative paths, `GLOBALROOT`, cross-origin `Origin` headers, and reserved Windows filenames.

### Changed
- Deduplicated fallback `tkinter` file dialogs into `_tk_dialog` and split HTTP API handling into `_api_get` and `_api_post`.
- Launched target applications via `subprocess.Popen` with the executable directory as `cwd` instead of `os.startfile`.
- Suppressed redundant periodic `/api/ping` and `sendBeacon` calls when running inside the native desktop window.

### Fixed
- Released previous `HICON` handles via `DestroyIcon` in `set_window_icon` and re-read saved theme in `apply_chrome` so reloading keeps the matching dark/light title bar.
- Added a safety exit timer on window close (`win.events.closed`).
- Decoded UTF-16-LE (even and odd offsets) and MBCS strings before lowercasing when matching `.lnk` shortcut targets so non-ASCII paths work reliably.
- Normalized `\\?\` prefixes in `Session.__init__`, reset folder search cycle index when editing the query, and capped client `iconCache` to 512 entries.

### Security
- Required explicit drive-letter absolute paths (`^[A-Za-z]:\`) in `is_local_abs`.
- Blocked Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`..`COM9`, `LPT1`..`LPT9`) and empty stems in `safe_filename`.
- Validated the `Origin` request header alongside `Host`.
- Verified complete `Content-Length` reads in `/api/save` before writing exported files, and returned generic `internal error` messages for unexpected non-`OSError` failures.

## [1.3.0] - 2026-12-10
### Added
- Native Windows desktop window via `pywebview` (built-in Microsoft Edge WebView2 runtime) instead of opening a tab in an external browser. Browser mode remains available with `--browser` or as an automatic fallback when WebView2 is missing.
- Custom application icon in the window title bar and Windows taskbar (`SetCurrentProcessExplicitAppUserModelID` and `WM_SETICON`), plus synced dark/light native title bar via `DwmSetWindowAttribute`.
- Persistent preferences stored in `%LOCALAPPDATA%\FolderWeb\prefs.json` so theme and language survive dynamic port changes.
- Native Save As dialog (`POST /api/save`) for PNG and JSON exports inside the desktop window, and immediate shutdown on closing the window.
- Release workflow now publishes the matching section from `CHANGELOG.md` and the `FolderWeb.exe` SHA-256 digest via `scripts/release_notes.py`.
- Adaptive light/dark SVG logo and real application screenshots in `README.md` and `README.ru.md`.

### Security
- Replaced `startswith` static-path check with `unquote`, NUL/backslash rejection, and `os.path.commonpath`.
- Moved side-effecting endpoints (`browse`, `launch`, `open`, `elevate`) to `POST`, restricted `/api/launch` to local `.exe` files, rejected UNC paths, added `Host` header validation, `hmac.compare_digest` token verification, strict `CSP` (`script-src 'self'`), `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and `X-Content-Type-Options: nosniff`.
- Scrubbed the session token from `location.search` via `history.replaceState` after storing it in `sessionStorage`.

## [1.2.0] - 2026-12-10
### Added
- Dark theme (warm charcoal palette with no purple tint, neon, shadows, or gradients), saved in `localStorage` and initialized from `prefers-color-scheme`.
- Interface and legal modal localization in 8 languages: Russian, English, Spanish, Polish, Ukrainian, Simplified Chinese, Japanese, and Korean.
- Real application icons extracted directly from `.exe` resources via Win32 API (`PrivateExtractIconsW` / `ExtractIconExW`) and rendered as PNG with monogram fallback in the app list, top bar, details header, and canvas graph.
- GitHub release setup: MIT license, `.gitignore`, `CONTRIBUTING.md`, bilingual README, issue templates, `scripts/check.py`, and GitHub Actions workflows for CI and tagged releases.

## [1.1.0] - 2026-12-10
### Added
- Standalone `FolderWeb.exe` packaging with PyInstaller, custom icon generator, and version info resource.
- Paper-and-ink flat UI redesign with sharp corners, ledger summary table, loading skeletons, live self-analysis demo, data policy modal, and terms of use modal.
- One-click relaunch as administrator (`/api/elevate`) and automatic server shutdown when the UI window closes.

### Fixed
- Stripped trailing garbage after the null terminator in `GetFileVersionInfoW` strings.
- Normalized `\\?\` extended path prefixes to avoid duplicate owned roots.
- Stacked the details panel below the graph on narrow viewports (`<= 1050px`).

## [1.0.0] - 2026-12-10
### Added
- Initial Windows process and folder mapper using Python standard library and Win32 API (`ctypes`).
- Static inspection (install root, name match, registry `Uninstall` and `Software` keys, `.lnk` shortcuts) and runtime inspection (process tree, DLL modules, PEB cwd and command line, open disk handles).
- Interactive Barnes-Hut force-directed canvas graph, sortable list view, live watch mode, folder size lookup, and PNG/JSON export.

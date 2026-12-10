# Changelog

All notable changes to FolderWeb are documented in this file.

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

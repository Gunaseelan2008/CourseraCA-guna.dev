# Changelog

All notable changes to **CourseraCA-guna.dev** are documented in this file. The format loosely follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [2.1.0] - 2027-01-01

### Added
- **Native Windows One-Click Installer (`installer/`):** Zero-dependency C# WinForms executable compiled with Windows' built-in .NET Framework 4.x `csc.exe`, featuring:
  - Instant 1-click install & launch in Microsoft Edge (dedicated profile + Desktop & Start Menu shortcuts).
  - Guided 3-second setup for Google Chrome, Brave, and main Edge (auto-extract, clipboard copy, opens extensions page).
  - Clean Uninstall, Open Folder, Copy Path, and CLI flags (`--self-test`, `--extract-to`).
- **Android Packaging:** `build-installer.ps1` now emits `CourseraCA-guna.dev-Android-Mises.zip` for Mises/Kiwi Browser users on Android.
- **Modular Core Libraries:** Extracted pure helpers into `src/lib/gemini-core.js` and `src/lib/coursera-utils.js`.
- **Automated Quality Tooling:**
  - `scripts/lint.mjs` (syntax checks, JSON validation, secret leak scanner, README Markdown image check).
  - `tests/*.test.mjs` using Node's built-in `node --test` runner (unit tests for prompt building, chunking, JSON parsing, route parsing, noise stripping, and MV3 manifest integrity).
  - `.github/workflows/ci.yml` running lint, tests, clean/sealed builds on Linux, and compiling + self-testing the Windows `.exe` installer on Windows.
- **Documentation Suite:** Added `docs/ARCHITECTURE.md` (with Mermaid diagrams), `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `installer/README.md`, and `.editorconfig`.

### Changed
- Default `npm run build` now produces a clean, transparent, review-friendly `dist/` bundle with `checksums.sha256.json`. Heavy obfuscation/tamper-sealing moved to opt-in `npm run build:sealed`.
- Cleaned unused dev dependencies (`@mlc-ai/web-llm`, `esbuild`) and unreferenced vendor bundle.
- Replaced non-ASCII em-dash in `manifest.json` description for reliable tooling compatibility.

### Fixed
- Fixed broken Markdown image/video syntax in the root `README.md` Demo section so both the preview GIF and embedded GitHub video player render cleanly.

## [2.0.0] - 2026-12-17

### Added
- Open-source direct-access release (removed Firebase authentication and approval gates).
- Local-only BYOK Google Gemini API key storage inside `chrome.storage.local`.
- Auto-playing demo preview GIF and compressed 720p demo video in `demo/`.
- Low-token multimodal Gemini quiz solver with local cache, previous-attempt feedback learning, Shadow DOM floating panel, and course video/reading skip (`Alt+S`).

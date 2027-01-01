# Changelog

All notable changes to **CourseraCA-guna.dev** are documented in this file. The format loosely follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [2.1.0] - 2027-01-01

### Added
- **Windows One-Click Installer (GitHub Releases):** Prebuilt `CourseraCA-guna.dev-Setup.exe` published on GitHub Releases for guided 3-second Google Chrome and Brave setup (auto-extracts extension, opens extensions page, copies folder path to clipboard).
- **Android Packaging (GitHub Releases):** `CourseraCA-guna.dev-Android-Mises.zip` published on GitHub Releases for Mises/Kiwi Browser users on Android.
- **Modular Core Libraries:** Extracted pure helpers into `src/lib/gemini-core.js` and `src/lib/coursera-utils.js`.
- **Automated Quality Tooling:**
  - `scripts/lint.mjs` (syntax checks, JSON validation, secret leak scanner, README Markdown image check).
  - `tests/*.test.mjs` using Node's built-in `node --test` runner (unit tests for prompt building, chunking, JSON parsing, route parsing, noise stripping, and MV3 manifest integrity).
  - `.github/workflows/ci.yml` running lint, tests, and clean/sealed extension builds.
- **Documentation Suite:** Added `docs/ARCHITECTURE.md` (with Mermaid diagrams), `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, and `.editorconfig`.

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

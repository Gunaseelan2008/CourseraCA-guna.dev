# CourseraCA-guna.dev

> Open-source **Manifest V3** browser extension & **native Windows 1-click installer** that acts as a multimodal AI study and course productivity assistant for Coursera — powered by **Google Gemini AI** with **zero login, zero external backend, and 100% local privacy**.

[![CI](https://github.com/Gunaseelan2008/CourseraCA-guna.dev/actions/workflows/ci.yml/badge.svg)](https://github.com/Gunaseelan2008/CourseraCA-guna.dev/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-2.1.0-06b6d4)
![Manifest](https://img.shields.io/badge/Manifest-V3-7c3aed)
![Installer](https://img.shields.io/badge/Windows-1--Click%20.exe-10b981)
![License](https://img.shields.io/badge/license-MIT-22c55e)

---

## Engineering & AI Highlights

- **Multimodal Vision-Language Quiz Engine:** Extracts question stems, code snippets (preserving indentation), LaTeX/formulas, SVG/`<canvas>` diagrams, and image-based options into structured Gemini `inlineData` payloads.
- **Token-Optimized Structured JSON Solver:** Enforces compact JSON schema output (`{ i, r, s, t }`) with reasoning-before-selection, bounded batch chunking (`maxPerChunk=8`, `maxImages=5`), thinking-budget control, and an automatic model fallback chain (`404` / `429` / `5xx`).
- **Adaptive Local Cache & Negative-Feedback Memory:** Caches confirmed answers locally in `chrome.storage.local` (0 tokens on repeat) and records incorrect attempts (`W:` / `WC:` constraints + page feedback hints) so retakes avoid repeating wrong selections.
- **Course Productivity Automation (`Alt + S`):** Marks video lectures and reading supplements complete across an enrolled course with a live progress HUD while skipping unsupported manual tasks (Honor Code inputs, Monaco coding editors, peer-graded tasks).
- **Isolated Shadow DOM UI:** Compact, draggable floating assistant panel inside Coursera plus a detachable toolbar dashboard popup.
- **Native Windows 1-Click Installer (`installer/`):** Zero-dependency C# WinForms executable compiled with Windows' built-in .NET Framework 4.x `csc.exe` — no Python, Node, or extra runtimes needed for end users.
- **Automated Quality & CI:** Modular pure libraries (`src/lib/`), `node --test` unit & manifest tests, static secret/syntax/Markdown linter, and GitHub Actions CI building and self-testing both Linux extension builds and the Windows `.exe`.

---

## Architecture Overview

```mermaid
flowchart LR
    UI["Popup / Settings / Shadow DOM Panel"] --> CS["src/content.js + src/lib/coursera-utils.js"]
    CS --> DOM["Coursera DOM & Canvas"]
    CS --> SW["src/background.js + src/lib/gemini-core.js"]
    SW --> API["Google Gemini REST API"]
    UI <--> Store["chrome.storage.local (100% Local)"]
    CS <--> Store
    SW <--> Store
```

Read the full sequence diagram, module breakdown, and security posture in **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)**.

---

## Demo

![CourseraCA-guna.dev Demo Preview](demo/demo-preview.gif)

Watch the full setup & walkthrough video with audio directly below (or open [`demo/CourseraCA-guna.dev-Demo.mp4`](demo/CourseraCA-guna.dev-Demo.mp4)):

https://github.com/user-attachments/assets/d28d0b13-8db4-40eb-8adb-75570d103e21

> Demonstrates: **Zero-Login Setup** -> **Free Gemini API Key Configuration** -> **1-Click Course Skip (`23/23` videos & readings)** -> **Multimodal AI Quiz Solver (`Your grade: 100%`)**.

---

## Installation

### Option 1: Windows One-Click Setup (`.exe`) — Recommended for Most Users

No ZIP extracting or folder hunting needed!

1. Download **`CourseraCA-guna.dev-Setup.exe`** from the latest **GitHub Actions CI artifact / Releases** page *(or build it locally in 2 seconds with `powershell -ExecutionPolicy Bypass -File installer/build-installer.ps1`)*.
2. Double-click **`CourseraCA-guna.dev-Setup.exe`**.
3. Pick your browser mode:
   - **Microsoft Edge (Instant 1-Click):** Extracts cleanly to `%LOCALAPPDATA%\CourseraCA-guna.dev\extension`, creates Desktop & Start Menu shortcuts, and launches Coursera with the extension **already loaded — zero manual steps**.
   - **Google Chrome / Brave / Main Edge (Guided 3-Second Load):** Extracts permanently, copies the path to your clipboard, and opens `chrome://extensions` (`Developer mode` ON -> `Load unpacked` -> press `Ctrl+V` + `Enter`).

> *Why can't Chrome launch unpacked extensions directly via shortcut?* Google Chrome 137+ removed `--load-extension` from branded stable builds for security, while Microsoft Edge still supports it on a dedicated profile. See [`installer/README.md`](installer/README.md) for technical details.

### Option 2: Load Source Directly (Chrome / Edge / Brave / Linux / macOS)

1. Clone this repository:
   ```bash
   git clone https://github.com/Gunaseelan2008/CourseraCA-guna.dev.git
   ```
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
3. Turn **ON** **Developer mode** (top-right).
4. Click **Load unpacked** and select the **`coursera-quiz-extension`** folder.
5. *(Optional for Quiz Solving)* Open **Settings** -> click **Get Free API Key** ([Google AI Studio](https://aistudio.google.com/api-keys)) -> paste your key -> **Test & Save Key**. *(Course video/reading skipping works even without an API key!)*

### Option 3: Android Phones (Mises / Kiwi Browser)

Chrome on Android does **not** support Chrome extensions, and Coursera's Google Sign-In blocks embedded WebView `.apk` wrappers (`disallowed_useragent`). To run this extension on Android:

1. Install **Mises Browser** or **Kiwi Browser** from Google Play.
2. Import **`CourseraCA-guna.dev-Android-Mises.zip`** *(built automatically by `installer/build-installer.ps1` and attached to CI artifacts)*.
3. Open **Extensions** -> toggle **Developer mode** ON -> tap **`+ (from .zip/.crx/.user.js)`** -> select the `.zip`.

---

## Keyboard Shortcuts

| Shortcut (Windows / Linux) | Shortcut (Mac) | Action |
| --- | --- | --- |
| `Alt + Q` | `Ctrl + Shift + Q` | Solve current quiz (local cache + feedback first) |
| `Shift + Alt + Q` | `Shift + Alt + Q` | Force fresh Gemini solve (bypass cache) |
| `Alt + S` | `Ctrl + Shift + S` | Skip entire course videos & readings |
| `Alt + W` | `Command + B` | Open extension popup |

---

## Development, Testing & Building

```bash
cd coursera-quiz-extension
npm install            # Installs dev-only optional obfuscator
npm run lint           # Syntax check, JSON validation, secret leak scan & README check
npm test               # Node built-in unit & manifest integrity tests
npm run check          # Runs lint + test
npm run build          # Clean, review-friendly dist/ + checksums.sha256.json
npm run build:sealed   # Optional tamper-sealed obfuscated distribution build
```

To compile the native Windows `.exe` installer and Android `.zip` package:

```powershell
powershell -ExecutionPolicy Bypass -File installer/build-installer.ps1
.\release\CourseraCA-guna.dev-Setup.exe --self-test
```

---

## Project Structure

```text
CourseraCA-guna.dev/
├── .github/
│   ├── workflows/ci.yml           # Automated lint, unit tests, builds & Windows installer CI
│   ├── ISSUE_TEMPLATE/
│   └── PULL_REQUEST_TEMPLATE.md
├── docs/
│   └── ARCHITECTURE.md            # System & sequence diagrams, privacy & build design
├── installer/
│   ├── CourseraCASetup.cs         # Native C# WinForms 1-click installer (zero dependencies)
│   ├── build-installer.ps1        # Builds Windows .exe + Android Mises/Kiwi .zip
│   └── README.md
├── demo/                          # Preview GIF & compressed 720p walkthrough MP4
├── coursera-quiz-extension/
│   ├── manifest.json              # MV3 manifest (v2.1.0)
│   ├── package.json               # lint, test, check, build, build:sealed scripts
│   ├── assets/                    # Extension icons & brand logo
│   ├── scripts/
│   │   ├── lint.mjs               # Static syntax, JSON, secret & Markdown verifier
│   │   └── build.mjs              # Clean (default) & --sealed MV3 builder
│   ├── tests/
│   │   ├── gemini-core.test.mjs   # Prompt, chunking, model & JSON parser tests
│   │   ├── coursera-utils.test.mjs# Route, cache key, noise & matching tests
│   │   └── manifest.test.mjs      # MV3 manifest & permission integrity tests
│   └── src/
│       ├── lib/
│       │   ├── gemini-core.js     # Pure Gemini prompt/schema/parser library
│       │   └── coursera-utils.js  # Pure Coursera route/text/cache helpers
│       ├── background.js          # MV3 service worker & model fallback engine
│       ├── content.js             # DOM extractor, video skip & Shadow DOM panel
│       ├── popup.html / .js       # Toolbar dashboard popup
│       ├── settings.html / .js    # API key & automation configuration UI
│       └── ui/                    # Stylesheets
├── CHANGELOG.md
├── CONTRIBUTING.md
├── SECURITY.md
└── LICENSE                        # MIT License
```

---

## Privacy, Permissions & Responsible Use

- **100% Local Data:** Your Gemini API key, answer cache, and feedback history stay inside `chrome.storage.local`. Zero external developer backend or tracking exists.
- **Minimal Permissions:** Only `storage`, `activeTab`, `scripting`, `*://*.coursera.org/*`, and `https://generativelanguage.googleapis.com/*`. See [`SECURITY.md`](SECURITY.md) for full details.
- **Responsible Use:** Designed as an assistive study and productivity tool. AI-generated responses may occasionally contain errors — keep **Auto-submit** disabled when reviewing solutions. Peer-graded assignments, interactive coding labs, Honor Code agreements, and discussions remain manual.

---

## Author & Links

- **Developer:** Gunaseelan B (`< guna.dev />`)
- **Instagram:** [@it.x._.mee._.guna.dev](https://www.instagram.com/it.x._.mee._.guna.dev/)
- **LinkedIn:** [gunaseelan2008](https://www.linkedin.com/in/gunaseelan2008/)
- **Contributing:** See [`CONTRIBUTING.md`](CONTRIBUTING.md)
- **Security:** See [`SECURITY.md`](SECURITY.md)
- **Changelog:** See [`CHANGELOG.md`](CHANGELOG.md)

## License

Released under the [MIT License](LICENSE).

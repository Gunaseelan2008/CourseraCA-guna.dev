# Architecture — CourseraCA-guna.dev (v2.1.0)

This document describes the system architecture, module boundaries, multimodal quiz pipeline, data storage model, and native Windows installer design.

## 1. High-Level System Architecture

```mermaid
flowchart TD
    User["User (Chrome / Edge / Brave / Mises)"] --> Popup["Toolbar Popup (src/popup.html + popup.js)"]
    User --> Settings["Settings Page (src/settings.html + settings.js)"]
    User --> Panel["Shadow DOM Floating Panel (src/content.js)"]

    Popup -->|chrome.tabs.sendMessage| Content["Content Script (src/content.js)"]
    Panel --> Content
    Content -->|Uses pure helpers| Utils["src/lib/coursera-utils.js"]

    Content -->|DOM & Canvas Extraction| CourseraDOM["Coursera Web Page / Same-Origin Iframes"]
    Content -->|Course Progress API| CourseraAPI["Coursera Web APIs (same-origin CSRF)"]
    Content -->|SOLVE_QUIZ payload| SW["Service Worker (src/background.js)"]

    SW -->|Imports pure logic| GeminiCore["src/lib/gemini-core.js"]
    SW -->|HTTPS + x-goog-api-key| GeminiAPI["Google Gemini REST API (generativelanguage.googleapis.com)"]

    Popup <-->|Read / Write| Storage["chrome.storage.local (Keys, Cache, Feedback, Stats)"]
    Settings <-->|Read / Write| Storage
    Content <-->|Read / Write| Storage
    SW <-->|Read / Write| Storage
```

## 2. Module Responsibilities

| File | Environment | Responsibility |
| --- | --- | --- |
| `src/lib/gemini-core.js` | Service worker (`importScripts`) & Node tests | Default settings, allowed Gemini model list, thinking-budget map, JSON schema, prompt builder, multimodal chunking, and strict JSON answer parser. |
| `src/lib/coursera-utils.js` | Content script & Node tests | Text normalization, deterministic cache keys, Coursera URL route parsing, metadata noise stripping, and option matching. |
| `src/background.js` | MV3 service worker | Gemini REST client with automatic model fallback (`404`/`429`/`5xx`/`400`), thinking-config downgrade retry, token accounting, and cross-frame video skip relay. |
| `src/content.js` | Coursera content script | DOM/iframe question extraction, `<canvas>` & figure capture, Honor Code / Monaco editor exclusion, cache + negative-feedback engine, course video/reading completion, and isolated Shadow DOM UI. |
| `src/popup.html` / `popup.js` | Extension action popup | Quick-action dashboard, pop-out window support, live token/cache telemetry, and direct settings link. |
| `src/settings.html` / `settings.js` | Extension options page | BYOK Gemini API key configuration, live key test, model selector, and automation toggles. |
| `installer/CourseraCASetup.cs` | Windows (.NET 4.x `csc.exe`) | Native standalone setup UI embedding the clean MV3 zip for instant Edge install and guided Chrome/Brave load. |

## 3. Multimodal Quiz Solving & Adaptive Feedback Flow

```mermaid
sequenceDiagram
    participant U as User
    participant C as content.js
    participant S as chrome.storage.local
    participant B as background.js
    participant G as Gemini REST API

    U->>C: Trigger Solve (Alt+Q or Button)
    C->>C: Extract questions, options, stem & option visuals
    C->>S: Lookup quizAnswerCache & quizFeedbackHistory
    alt Confirmed Cache Hit (non-forced)
        S-->>C: Return cached answer (0 tokens)
    else Cache Miss or Force Refresh
        C->>B: SOLVE_QUESTIONS (batched payload + W/WC/H hints)
        B->>B: chunkQuizQuestions(maxPerChunk=8, maxImages=5)
        B->>G: POST :generateContent (structured JSON schema)
        G-->>B: Compact JSON { a: [{ i, r, s, t }] } + usageMetadata
        B->>B: parseCompactGeminiJson & update tokenStats
        B-->>C: Validated answers + token usage
    end
    C->>C: Apply selections to DOM (respecting exclusions)
    U->>C: Submit & view graded attempt
    C->>S: Capture correct/incorrect feedback into history
```

## 4. Build & Distribution Modes

- **Clean Build (`npm run build`):** Produces a readable, review-friendly MV3 package inside `dist/` alongside `dist/checksums.sha256.json` containing SHA-256 digests of every file.
- **Sealed Build (`npm run build:sealed`):** Optional hardened package using `javascript-obfuscator` and three-level SHA-256 cross-file integrity seals for tamper-evident distribution.
- **Native Windows Installer (`installer/build-installer.ps1`):** Compiles `installer/CourseraCASetup.cs` with the built-in Windows .NET Framework `csc.exe` compiler, embeds a clean extension archive (also emitted as `CourseraCA-guna.dev-Android-Mises.zip` for Android Mises/Kiwi Browser users), and supports `--self-test` and `--extract-to <path>`.

## 5. Privacy & Security Posture

- **Zero Developer Backend:** No Firebase, analytics SDKs, telemetry endpoints, or developer-owned servers exist in `v2.x`.
- **Minimal Host Permissions:** Strictly limited to `*://*.coursera.org/*` and `https://generativelanguage.googleapis.com/*`.
- **Local-Only Storage:** Your Gemini API key, answer cache, feedback history, and token counters remain strictly inside `chrome.storage.local`.
